import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { gerarCsvRespostas, neutralizarFormulaCsv, RespostaRow } from './campanhaRespostasCsv'

// SEC-001 — CSV Formula Injection no export de respostas.
// Protegido (medido no LibreOffice 26.2 com fórmulas "=" e avaliação ligada): separadores ";",
// ",", tabulação e os três juntos, com ou sem remoção de espaços.
// NÃO protegido: separadores espaço ou "|". Excel não foi testado; + - @ seguem a orientação OWASP.

const linha = (extra: Partial<RespostaRow> = {}): RespostaRow => ({
  id: '1', tipo: 'feedback', data_hora: new Date('2026-07-10T12:00:00Z'), usuario_id: null, usuario_nome: null, usuario_email: null,
  cliente_id: null, cliente_nome: null, unidade_id: null, unidade_nome: null, perfil: null, usuario_tipo: null, estado: null,
  nota: null, comentario: null, telefone: null, confirmacao_leitura: false, ...extra,
})

// Leitor de planilha simplificado: aspas só delimitam quando abrem a célula.
function celulas(csv: string, sep: string): string[] {
  const out: string[] = []
  let atual = '', aspas = false, inicio = true
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]
    if (aspas) {
      if (c !== '"') atual += c
      else if (csv[i + 1] === '"') { atual += '"'; i++ }
      else aspas = false
    } else if (c === '"' && inicio) { aspas = true; inicio = false }
    else if (c === sep || c === '\n' || c === '\r') { out.push(atual); atual = ''; inicio = true }
    else { atual += c; inicio = false }
  }
  out.push(atual)
  return out
}
const executavel = (c: string) => /^[\s\p{Cc}\p{Cf}]*(?:[=＝]|[+\-@＋－＠](?!\s|$))/u.test(c) && !/^[+-]?\d+(?:[.,]\d+)?$/.test(c)

describe('neutralizarFormulaCsv', () => {
  test('gatilhos no início do campo ganham apóstrofo', () => {
    for (const v of ['=1+1', '+1+1', '-1+1', '@SUM(1)', '＝1', '＋a', '－a', '＠a', '- item', '+55 (83) 90000-0000']) {
      assert.equal(neutralizarFormulaCsv(v), `'${v}`, v)
    }
  })
  test('precedidos de espaços, tabulação, controles e caracteres invisíveis', () => {
    for (const p of [' ', '   ', '\t', '\r', '\n', '\r\n', '\x00', '\x0b', '\u00a0', '\u200b', '\ufeff']) {
      assert.equal(neutralizarFormulaCsv(`${p}=1+1`)[0], "'", JSON.stringify(p))
    }
    assert.equal(neutralizarFormulaCsv('\ttexto'), "'\ttexto")
  })
  test('textos legítimos não mudam', () => {
    for (const v of ['', 'ok', 'Maria D\'Ávila', 'a@x.invalid', 'bem-vindo', '2 + 2 = 4', ' espaços ', '(83) 90000-0000',
      'linha1\nlinha2', 'lista:\n- item\n- outro', 'sim, mas - demorou', 'bom; rápido', '123', '[object Object]']) {
      assert.equal(neutralizarFormulaCsv(v), v, JSON.stringify(v))
    }
  })
  test('número puro com sinal é preservado', () => {
    for (const v of ['-5', '+5583900000000', '-3,5', '-3.5']) assert.equal(neutralizarFormulaCsv(v), v)
  })
  test('trechos que virariam célula com vírgula, tabulação ou quebra de linha', () => {
    assert.equal(neutralizarFormulaCsv('x,=1+1'), "x,'=1+1")
    assert.equal(neutralizarFormulaCsv('x\t@a'), "x\t'@a")
    assert.equal(neutralizarFormulaCsv('x\n"=1+1"'), "x\n\"'=1+1\"")
    assert.equal(neutralizarFormulaCsv('a, -5'), 'a, -5')
  })
  test('é idempotente e suporta conteúdo longo', () => {
    const v = `=${'a,=1\n'.repeat(20_000)}${' '.repeat(20_000)}`
    const uma = neutralizarFormulaCsv(v)
    assert.equal(neutralizarFormulaCsv(uma), uma)
    assert.equal(uma.replace(/'/g, ''), v)
  })
})

describe('gerarCsvRespostas com conteúdo hostil', () => {
  const hostis = ['=1+1', ' =1+1', '\t=1+1', 'x,=1+1', 'x\t=1+1', 'x\r\n=1+1', 'x;=1+1', 'x,"=1+1"', 'x",=1+1', 'a;"b,=1+1', '"=1+1', 'x, @a', '@a', '+a', '-a']
  const csv = gerarCsvRespostas('=titulo,=2', hostis.map(v => linha({
    usuario_id: v, usuario_nome: v, usuario_email: v, cliente_id: v, cliente_nome: v, unidade_id: v, unidade_nome: v,
    perfil: v, usuario_tipo: v, estado: v, comentario: v, telefone: v,
  })))
  for (const sep of [';', ',', '\t']) {
    test(`nenhuma célula executável com separador ${JSON.stringify(sep)}`, () => {
      assert.deepEqual(celulas(csv, sep).filter(executavel), [])
    })
  }
  test('notas, datas, nulos, escaping e estrutura preservados', () => {
    const [, l1, l2] = gerarCsvRespostas('T', [linha({ nota: -5, comentario: 'diz "oi"; tchau', telefone: '-5' }), linha()]).split('\r\n')
    assert.equal(l1, 'T;10/07/2026, 09:00:00;;;;;;;;;;;-5;"diz ""oi""; tchau";-5;Não')
    assert.equal(l2, 'T;10/07/2026, 09:00:00;;;;;;;;;;;;;;Não')
  })
})
