import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { encerrarRuntimeInterno, limparArmazenamentoInterno, ouvirSessaoInvalida } from '../services/onboardingRuntime'
import { get, post, setUnauthorizedHandler, setForbiddenHandler } from '../services/api'
import type { AdminUser } from '../types'
import { criarRefreshUnico } from '../utils/refreshUnico'
import { escopoListas, memoriaListas } from '../utils/memoriaListas'

interface AuthContextValue {
  user: AdminUser | null
  // true só durante a checagem inicial (GET /auth/me no mount) — RequireAuth
  // usa isso pra mostrar loading em vez de redirecionar cedo demais pro /login.
  loading: boolean
  // true do clique em Sair até a próxima autenticação — RequireAuth manda sempre pro /login.
  saiu: boolean
  login:(email: string, senha: string) => Promise<void>
  logout: () => Promise<void>
  // Relê /auth/me depois de uma ação que muda a situação da conta (avisos do
  // topo). Falha é silenciosa: não desloga (só um 401 faz isso).
  atualizarUsuario: () => Promise<void>
  trocarSenha: (senha_atual: string, nova_senha: string, confirmar_senha: string) => Promise<void>
  // Fase 6B — cadastro público self-service. Mesmo formato de resposta de
  // login/me (usuarioPublico) e já autenticado (o backend seta o cookie de
  // sessão dentro de POST /auth/cadastro) — setUser aqui já é a "entrada
  // automática" completa, sem precisar de um login separado depois.
  cadastrar: (dados: { nome: string; empresa: string; email: string; senha: string }) => Promise<void>
  // "Esqueci minha senha" — nenhum dos dois autentica (não fazem setUser),
  // são fluxos públicos completos em si mesmos. esqueciSenha devolve sempre
  // a mesma mensagem genérica (o backend nunca revela se o e-mail existe);
  // redefinirSenha só confirma sucesso, o próprio caller redireciona pro
  // /login (regra explícita da tarefa: nunca autenticar automaticamente
  // depois de um reset).
  esqueciSenha: (email: string) => Promise<{ mensagem: string }>
  redefinirSenha: (token: string, nova_senha: string) => Promise<{ mensagem: string }>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [saiu, setSaiu] = useState(false)
  const saindo = useRef(false) // mesma marca, para o handler de 401 registrado uma única vez
  // No render (idempotente), antes de qualquer tela filha ler: logout, troca de identidade ou de acesso descarta tudo.
  memoriaListas.CAMPANHAS.definirEscopo(escopoListas(user, 'CAMPANHAS'))
  memoriaListas.JORNADAS.definirEscopo(escopoListas(user, 'JORNADAS'))
  memoriaListas.TOURS.definirEscopo(escopoListas(user, 'TOURS'))
  memoriaListas.REGUA_FEEDBACK.definirEscopo(escopoListas(user, 'REGUA_FEEDBACK'))

  useEffect(() => {
    // Qualquer 401 de rota admin (sessão expirou, cookie foi limpo em outra
    // aba etc.) derruba o usuário local — RequireAuth reage disso navegando
    // pra /login. Registrado uma vez, pro app inteiro (não só pra este effect).
    // Runtime de onboarding interno (se carregado) para por segurança: limpa o namespace e recarrega a rota atual.
    // Durante a saída explícita quem encerra o runtime é logout(): recarregar a rota atual aqui disputaria o destino.
    setUnauthorizedHandler(() => { setUser(null); if (!saindo.current) encerrarRuntimeInterno() })
    ouvirSessaoInvalida() // 401/409 das chamadas do próprio widget interno também encerram o runtime

    // Fase 6 de permissões personalizadas — 403 de qualquer rota admin
    // (autorização, não autenticação) dispara uma revalidação de /auth/me,
    // pra Sidebar/rotas/botões refletirem uma permissão personalizada que o
    // SUPER_ADMIN alterou enquanto este usuário já estava logado (o backend
    // já aplica a mudança na hora; só o front ficava com permissoes_efetivas
    // desatualizadas até reload/login). criarRefreshUnico garante no máximo
    // 1 GET /auth/me em voo por vez, mesmo com vários 403 quase simultâneos
    // (ver utils/refreshUnico.ts) — nunca um por 403, nunca um loop (api.ts
    // nunca chama este handler pra respostas do próprio /auth/me). A
    // request original que recebeu o 403 continua rejeitando normalmente
    // pra quem chamou (nunca é repetida aqui); falha no próprio refresh
    // (rede etc.) é silenciosa de propósito — nunca desloga por causa
    // disso, só um 401 de verdade faz isso, via onUnauthorized acima.
    const refrescarPermissoes = criarRefreshUnico(() =>
      get<AdminUser>('/auth/me').then(setUser).catch(() => {})
    )
    setForbiddenHandler(() => { void refrescarPermissoes() })

    get<AdminUser>('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false))

    return () => {
      setUnauthorizedHandler(null)
      setForbiddenHandler(null)
    }
  }, [])

  // Troca de conta/tenant sem logout (ex.: sessão trocada em outra aba, revalidada por /auth/me ou 403): o runtime interno
  // carregado pertence à identidade anterior → limpa o namespace e recarrega a rota atual (a sessão nova é preservada).
  // Primeiro login (null → usuário) só limpa o namespace. Refresh com a MESMA identidade não faz nada (sem loop).
  const identidade = user ? `${user.id}:${user.tenant.id}` : null
  const identidadeAnterior = useRef<string | null>(null)
  useEffect(() => {
    const anterior = identidadeAnterior.current
    identidadeAnterior.current = identidade
    if (identidade && anterior !== identidade) {
      if (anterior) encerrarRuntimeInterno()
      else limparArmazenamentoInterno()
    }
  }, [identidade])

  const autenticar = (autenticado: AdminUser) => {
    saindo.current = false
    setSaiu(false)
    setUser(autenticado)
  }

  const login = async (email: string, senha: string) => {
    const logado = await post<AdminUser>('/auth/login', { email, senha })
    autenticar(logado)
  }

  const logout = async () => {
    saindo.current = true
    setSaiu(true)
    // Mesmo se a chamada falhar (ex.: já sem sessão), limpa o usuário local —
    // "sair" precisa funcionar mesmo com a sessão já inválida no servidor.
    await post('/auth/logout', {}).catch(() => {})
    setUser(null)
    // Runtime interno carregado: limpa o namespace e recarrega o documento no login (sem destroy parcial do widget).
    encerrarRuntimeInterno('/login')
    // ModalContratacaoBloqueio.tsx grava "fechada" em sessionStorage por
    // tenant+usuário — limpa aqui pra reabrir normalmente após login de
    // outro usuário/tenant na mesma aba, sem precisar saber qual era o
    // usuário atual (já perdido acima em setUser(null)).
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const chave = sessionStorage.key(i)
        if (chave?.startsWith('modal-bloqueio-fechada:')) sessionStorage.removeItem(chave)
      }
    } catch {}
  }

  const atualizarUsuario = () => get<AdminUser>('/auth/me').then(setUser).catch(() => {})

  // Resposta tem o mesmo formato de login/me (usuarioPublico) — já vem com
  // precisa_trocar_senha=false, então setUser aqui já libera a navegação
  // normal sem precisar de um novo GET /auth/me.
  const trocarSenha = async (senha_atual: string, nova_senha: string, confirmar_senha: string) => {
    const atualizado = await post<AdminUser>('/auth/trocar-senha', { senha_atual, nova_senha, confirmar_senha })
    setUser(atualizado)
  }

  const cadastrar = async (dados: { nome: string; empresa: string; email: string; senha: string }) => {
    const criado = await post<AdminUser>('/auth/cadastro', dados)
    autenticar(criado)
  }

  const esqueciSenha = (email: string) => post<{ mensagem: string }>('/auth/esqueci-senha', { email })

  const redefinirSenha = (token: string, nova_senha: string) =>
    post<{ mensagem: string }>('/auth/redefinir-senha', { token, nova_senha })

  return (
    <AuthContext.Provider value={{ user, loading, saiu, login, logout, atualizarUsuario, trocarSenha, cadastrar, esqueciSenha, redefinirSenha }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth precisa ser usado dentro de <AuthProvider>.')
  return ctx
}
