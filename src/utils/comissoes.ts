import {
  PagamentoComissao,
  PapelComissao,
  ProjecaoLinha,
  RegistroComissao,
  RegrasComissao,
  SituacaoContrato,
} from "../services/comissoes";
import {
  Cliente,
  periodoDeServico,
  ProdutoInteresse,
  produtoComEstabelecimento,
  somarMeses,
  ultimoDiaDoPrazo,
} from "../types";
import type { AbaSinergia, ColunaPlanilha, Destaque } from "./xlsxSinergia";

export type { SituacaoContrato };
export { somarMeses };

// Como a comissão funciona: o valor da ficha é MENSAL. Cada mês do contrato
// gera uma parcela de comissão para cada beneficiário. O cliente paga cada mês
// no dia 5 do mês seguinte, e é aí que a comissão passa a ficar "a pagar".
//
// Com o início do serviço na ficha, as parcelas são os meses do calendário, com
// valor proporcional aos dias no primeiro e no último; o serviço vai até a data
// final da ficha ou, sem ela, pelos meses de cada produto. Sem o início, contam
// meses cheios a partir da data de fechamento (ou do cadastro).

export type Parcela = {
  numero: number;
  // 1º dia do mês de referência.
  mes: number;
  // Valor do contrato cobrado no mês (já proporcional) e o de um mês cheio.
  base: number;
  baseCheia: number;
  // "27 de 31 dias", quando o mês não é cheio.
  proporcional?: string;
  percentual: number;
  valor: number;
  pagamento?: PagamentoComissao;
  // Chave em que o pagamento está gravado.
  registroId?: string;
  // Foi paga, mas já não se aplica (a regra ou o contrato mudou depois).
  naoSeAplicaMais: boolean;
  // O valor-base mudou depois do pagamento.
  valorMudouDepoisDePagar: boolean;
};

// A comissão de um contrato para um beneficiário, com suas parcelas.
export type LinhaComissao = {
  clienteId: string;
  chave: string;
  papel: PapelComissao;
  // Identifica a pessoa/entidade que recebe (uma pessoa pode receber por
  // papéis diferentes no mesmo contrato): "p_<id>", "e_<id>" ou "agencia".
  beneficiarioChave: string;
  beneficiarioNome: string;
  // Percentual que vale hoje neste contrato.
  percentual: number;
  // Tem percentual próprio neste contrato (diferente das regras).
  percentualProprio: boolean;
  parcelas: Parcela[];
};

// Alguém que receberia, mas está com 0% ajustado neste contrato.
export type ComissaoZerada = { chave: string; beneficiarioNome: string; papel: PapelComissao };

export type ContratoComissao = {
  clienteId: string;
  razaoSocial: string;
  vendedorId: string;
  vendedorNome: string;
  semVendedor: boolean;
  dataFechamento: number | null;
  inicioServico?: number;
  fimServico?: number;
  // Valor de um mês cheio no começo do contrato.
  valorMensal: number;
  // Quantidade de parcelas (meses cobrados).
  totalMeses: number;
  // Algum produto está sem tempo de contrato (conta só 1 mês).
  semPrazo: boolean;
  situacao: SituacaoContrato;
  veioPelaAgencia: boolean;
  linhas: LinhaComissao[];
  zeradas: ComissaoZerada[];
};

export const ROTULO_PAPEL: Record<PapelComissao, string> = {
  vendedor: "Vendedor que fechou",
  fixo: "Todos os contratos",
  estabelecimento: "Estabelecimento",
  agencia: "Agência",
};

function arredondar(valor: number) {
  return Math.round(valor * 100) / 100;
}

export function calcularComissao(base: number, percentual: number) {
  return arredondar((base * percentual) / 100);
}

// ---------- meses ----------

const NOMES_DOS_MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function rotuloMes(ms: number) {
  const d = new Date(ms);
  return `${NOMES_DOS_MESES[d.getMonth()]}/${d.getFullYear()}`;
}

// 1º dia do mês de uma data. A folga de 12h absorve diferença de fuso entre o
// aparelho que gravou e o que está lendo.
function inicioDoMes(ms: number) {
  const d = new Date(ms + 12 * 60 * 60 * 1000);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

// "2026-12": identifica o mês de referência de um pagamento.
export function chaveDoMes(ms: number) {
  const d = new Date(inicioDoMes(ms));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const DIA_DO_PAGAMENTO = 5;

// O mês é pago no dia 5 do mês seguinte.
export function vencimentoDaParcela(mes: number) {
  const d = new Date(inicioDoMes(mes));
  return new Date(d.getFullYear(), d.getMonth() + 1, DIA_DO_PAGAMENTO).getTime();
}

function mesDaParcela(inicio: number, numero: number) {
  const d = new Date(inicio);
  return new Date(d.getFullYear(), d.getMonth() + numero - 1, 1).getTime();
}

export type EstadoParcela = "paga" | "apagar" | "prevista";

// "A pagar": já chegou o dia 5 do mês seguinte. "Prevista": ainda não.
export function estadoDaParcela(paga: boolean, mes: number, agora = Date.now()): EstadoParcela {
  if (paga) return "paga";
  return vencimentoDaParcela(mes) <= agora ? "apagar" : "prevista";
}

export type Totais = { aPagar: number; previsto: number; pago: number };

export function somarPorEstado(itens: { paga: boolean; mes: number; valor: number }[]): Totais {
  const totais: Totais = { aPagar: 0, previsto: 0, pago: 0 };
  for (const item of itens) {
    const estado = estadoDaParcela(item.paga, item.mes);
    const campo = estado === "paga" ? "pago" : estado === "apagar" ? "aPagar" : "previsto";
    totais[campo] = arredondar(totais[campo] + item.valor);
  }
  return totais;
}

export function totaisDasParcelas(parcelas: Parcela[]) {
  return somarPorEstado(parcelas.map((p) => ({ paga: Boolean(p.pagamento), mes: p.mes, valor: p.valor })));
}

// Quanto uma comissão rende em um mês cheio: olha o primeiro mês em aberto.
export function comissaoPorMes(
  parcelas: { base: number; baseCheia?: number; percentual: number; valor: number; paga: boolean }[]
) {
  const referencia = parcelas.find((p) => !p.paga) ?? parcelas[parcelas.length - 1];
  if (!referencia) return null;
  const base = referencia.baseCheia ?? referencia.base;
  const valor = base === referencia.base ? referencia.valor : calcularComissao(base, referencia.percentual);
  return { base, valor, percentual: referencia.percentual };
}

// ---------- contratos ----------

// Um produto do contrato, ativo ou já liberado.
type Item = {
  estabelecimentoId: string;
  estabelecimentoNome: string;
  valorMensal: number;
  meses: number;
  semPrazo: boolean;
  liberadoEm?: number;
};

function paraItem(p: ProdutoInteresse): Item {
  const temPrazo = Boolean(p.prazoMeses && p.prazoMeses > 0);
  return {
    estabelecimentoId: p.estabelecimentoId || "",
    estabelecimentoNome: p.estabelecimentoNome || "",
    valorMensal: p.quantidade * p.valorUnitario,
    meses: temPrazo ? (p.prazoMeses as number) : 1,
    semPrazo: !temPrazo,
  };
}

// Cada produto conta uma vez só: se foi liberado e voltou para a ficha, vale o
// ativo; se foi liberado mais de uma vez, a liberação mais recente.
function itensDoContrato(cliente: Cliente): Item[] {
  const chaveDe = (p: ProdutoInteresse) => `${p.estabelecimentoId}::${p.id}`;
  const ativos = cliente.produtosInteresse.map((p) => produtoComEstabelecimento(p, cliente));
  const jaContados = new Set(ativos.map(chaveDe));
  const liberados: Item[] = [];
  for (const liberado of [...(cliente.produtosLiberados ?? [])].sort((a, b) => b.liberadoEm - a.liberadoEm)) {
    const produto = produtoComEstabelecimento(liberado, cliente);
    if (jaContados.has(chaveDe(produto))) continue;
    jaContados.add(chaveDe(produto));
    liberados.push({ ...paraItem(produto), liberadoEm: liberado.liberadoEm });
  }
  return [...ativos.map(paraItem), ...liberados];
}

// Quantos dias de um produto são cobrados em um mês.
type Fatia = { item: Item; dias: number };
type MesDoContrato = { numero: number; mes: number; diasNoMes: number; fatias: Fatia[] };

function ultimoDiaDoMes(mes: number) {
  const d = new Date(mes);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}

function meiaNoite(ms: number) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// Sem início do serviço: meses cheios contados a partir de `inicio`. Um produto
// liberado conta só nos meses do contrato que começaram antes da liberação.
function mesesCheios(itens: Item[], inicio: number): MesDoContrato[] {
  const total = Math.max(0, ...itens.map((i) => i.meses));
  return Array.from({ length: total }, (_, indice) => {
    const numero = indice + 1;
    const mes = mesDaParcela(inicio, numero);
    const diasNoMes = ultimoDiaDoMes(mes).getDate();
    const fatias = itens
      .filter(
        (i) => numero <= i.meses && (i.liberadoEm === undefined || somarMeses(inicio, numero - 1) < i.liberadoEm)
      )
      .map((item) => ({ item, dias: diasNoMes }));
    return { numero, mes, diasNoMes, fatias };
  });
}

// Com início do serviço: meses do calendário até o último dia de cada produto (a
// data final da ficha ou o prazo dele). Um produto liberado antes do fim é
// cobrado só até o dia da liberação.
function mesesDoServico(itens: Item[], inicioServico: number, fimServico: number | undefined): MesDoContrato[] {
  if (itens.length === 0) return [];
  const comeco = meiaNoite(inicioServico);
  const planejados = itens.map((item) => ({
    item,
    fim: meiaNoite(fimServico ?? ultimoDiaDoPrazo(comeco, item.meses)),
  }));
  const ultimo = new Date(Math.max(...planejados.map((p) => p.fim)));
  const primeiro = new Date(comeco);
  const total =
    (ultimo.getFullYear() - primeiro.getFullYear()) * 12 + ultimo.getMonth() - primeiro.getMonth() + 1;
  return Array.from({ length: Math.max(0, total) }, (_, indice) => {
    const mes = mesDaParcela(comeco, indice + 1);
    const fimDoMes = ultimoDiaDoMes(mes);
    const fatias: Fatia[] = [];
    for (const { item, fim } of planejados) {
      const liberadoAte = item.liberadoEm === undefined ? fim : meiaNoite(item.liberadoEm);
      const de = Math.max(comeco, mes);
      const ate = Math.min(fim, liberadoAte, fimDoMes.getTime());
      const dias = Math.round((ate - de) / 86400000) + 1;
      if (dias > 0) fatias.push({ item, dias });
    }
    return { numero: indice + 1, mes, diasNoMes: fimDoMes.getDate(), fatias };
  });
}

function mesesDoContrato(cliente: Cliente, itens: Item[]) {
  return cliente.inicioServico
    ? mesesDoServico(itens, cliente.inicioServico, cliente.fimServico)
    : mesesCheios(itens, cliente.dataFechamento ?? cliente.criadoEm);
}

// O que se cobra por um conjunto de produtos em um mês.
function valoresDoMes(fatias: Fatia[], diasNoMes: number) {
  const base = arredondar(fatias.reduce((t, f) => t + (f.item.valorMensal * f.dias) / diasNoMes, 0));
  const baseCheia = arredondar(fatias.reduce((t, f) => t + f.item.valorMensal, 0));
  const proporcional = fatias.every((f) => f.dias >= diasNoMes)
    ? undefined
    : fatias.every((f) => f.dias === fatias[0].dias)
      ? `${fatias[0].dias} de ${diasNoMes} dias`
      : "dias diferentes entre os produtos";
  return { base, baseCheia, ...(proporcional ? { proporcional } : {}) };
}

export type Cobranca = {
  mes: number;
  vencimento: number;
  base: number;
  baseCheia: number;
  proporcional?: string;
};

// O que o cliente paga, mês a mês (todos os produtos da ficha).
export function cobrancasDoCliente(cliente: Cliente): Cobranca[] {
  return mesesDoContrato(cliente, itensDoContrato(cliente))
    .map((m) => ({ mes: m.mes, vencimento: vencimentoDaParcela(m.mes), ...valoresDoMes(m.fatias, m.diasNoMes) }))
    .filter((c) => c.base > 0);
}

type Candidata = {
  chave: string;
  papel: PapelComissao;
  beneficiarioChave: string;
  beneficiarioNome: string;
  percentualPadrao: number;
  // Quais produtos entram na base desta comissão.
  conta: (item: Item) => boolean;
};

// Quem poderia receber neste contrato, segundo as regras de hoje.
function candidatasDoContrato(
  cliente: Cliente,
  itens: Item[],
  agencia: boolean,
  regras: RegrasComissao,
  nomeVendedor: (id: string) => string,
  nomeEstabelecimento: (id: string, nomeNaFicha: string) => string
): Candidata[] {
  const todos = () => true;
  const candidatas: Candidata[] = [];

  if (!cliente.semVendedor) {
    candidatas.push({
      chave: "vendedor",
      papel: "vendedor",
      beneficiarioChave: `p_${cliente.vendedorId}`,
      beneficiarioNome: nomeVendedor(cliente.vendedorId),
      percentualPadrao: regras.vendedorPercentual,
      conta: todos,
    });
  }

  for (const fixo of regras.fixos) {
    candidatas.push({
      chave: `fixo_${fixo.vendedorId}`,
      papel: "fixo",
      beneficiarioChave: `p_${fixo.vendedorId}`,
      beneficiarioNome: fixo.nome,
      percentualPadrao: fixo.percentual,
      conta: todos,
    });
  }

  const estabelecimentos = new Map(
    itens.filter((i) => i.estabelecimentoId).map((i) => [i.estabelecimentoId, i.estabelecimentoNome])
  );
  for (const [id, nomeNaFicha] of estabelecimentos) {
    candidatas.push({
      chave: `estab_${id}`,
      papel: "estabelecimento",
      beneficiarioChave: `e_${id}`,
      beneficiarioNome: nomeEstabelecimento(id, nomeNaFicha),
      percentualPadrao: regras.estabelecimentos[id] ?? 0,
      conta: (item) => item.estabelecimentoId === id,
    });
  }

  if (agencia) {
    candidatas.push({
      chave: "agencia",
      papel: "agencia",
      beneficiarioChave: "agencia",
      beneficiarioNome: regras.agenciaNome || "Agência",
      percentualPadrao: regras.agenciaPercentual,
      conta: todos,
    });
  }
  return candidatas;
}

// Pagamento gravado, com a chave em que está no documento.
type PagamentoGravado = { id: string; pagamento: PagamentoComissao };

function parcelaPaga({ id, pagamento }: PagamentoGravado, naoSeAplicaMais: boolean): Parcela {
  return {
    numero: pagamento.parcela,
    mes: inicioDoMes(pagamento.mes),
    base: pagamento.base,
    baseCheia: pagamento.base,
    percentual: pagamento.percentual,
    valor: pagamento.valor,
    pagamento,
    registroId: id,
    naoSeAplicaMais,
    valorMudouDepoisDePagar: false,
  };
}

// Linha feita só do que foi pago (beneficiário que saiu das regras, agência
// desmarcada, contrato marcado "sem vendedor", ficha excluída...).
function linhaDosPagamentos(
  clienteId: string,
  chave: string,
  pagas: PagamentoGravado[],
  percentualProprio: boolean,
  naoSeAplicaMais: boolean
): LinhaComissao {
  const parcelas = pagas
    .map((p) => parcelaPaga(p, naoSeAplicaMais))
    .sort((a, b) => a.mes - b.mes);
  const ultima = parcelas[parcelas.length - 1].pagamento as PagamentoComissao;
  return {
    clienteId,
    chave,
    papel: ultima.papel,
    beneficiarioChave: ultima.beneficiarioChave,
    beneficiarioNome: ultima.beneficiarioNome,
    percentual: ultima.percentual,
    percentualProprio,
    parcelas,
  };
}

function pagamentosPorChave(registro: RegistroComissao | undefined) {
  return Object.entries(registro?.pagamentos ?? {})
    .map(([chave, porMes]) => {
      const gravados: PagamentoGravado[] = Object.entries(porMes).map(([id, pagamento]) => ({ id, pagamento }));
      return [chave, gravados] as const;
    })
    .filter(([, pagas]) => pagas.length > 0);
}

const ORDEM_PAPEL: Record<PapelComissao, number> = { vendedor: 0, fixo: 1, estabelecimento: 2, agencia: 3 };

function ordenarLinhas(linhas: LinhaComissao[]) {
  return linhas.sort(
    (a, b) =>
      ORDEM_PAPEL[a.papel] - ORDEM_PAPEL[b.papel] || a.beneficiarioNome.localeCompare(b.beneficiarioNome, "pt-BR")
  );
}

export function montarContratosComissao(
  clientes: Cliente[],
  registros: Record<string, RegistroComissao>,
  regras: RegrasComissao,
  nomeVendedor: (id: string) => string,
  nomeEstabelecimento: (id: string, nomeNaFicha: string) => string
): ContratoComissao[] {
  const contratos: (ContratoComissao & { ordem: number })[] = [];
  const vistos = new Set<string>();

  for (const cliente of clientes) {
    const registro = registros[cliente.id];
    const pagos = new Map(pagamentosPorChave(registro));
    const fechado = cliente.estagio === "fechado" && !cliente.cancelado;
    if (!fechado && pagos.size === 0) continue;
    vistos.add(cliente.id);

    const itens = itensDoContrato(cliente);
    const meses = mesesDoContrato(cliente, itens);
    const totalMeses = meses.length;
    const veioPelaAgencia = registro?.agencia === true;
    const linhas: LinhaComissao[] = [];
    const zeradas: ComissaoZerada[] = [];

    for (const c of candidatasDoContrato(
      cliente,
      itens,
      veioPelaAgencia,
      regras,
      nomeVendedor,
      nomeEstabelecimento
    )) {
      const ajuste = registro?.percentuais?.[c.chave];
      const percentual = ajuste ?? c.percentualPadrao;
      // Pagamentos são reconhecidos pelo mês de referência: mudar as datas do
      // contrato não troca o mês que já foi pago.
      const gravadas = pagos.get(c.chave) ?? [];
      pagos.delete(c.chave);
      const porMes = new Map(gravadas.map((g) => [chaveDoMes(g.pagamento.mes), g]));
      const reconhecidas = new Set<string>();
      const parcelas: Parcela[] = [];

      if (fechado && percentual > 0) {
        for (const m of meses) {
          const valores = valoresDoMes(
            m.fatias.filter((f) => c.conta(f.item)),
            m.diasNoMes
          );
          if (valores.base <= 0) continue;
          const gravado = porMes.get(chaveDoMes(m.mes));
          if (gravado) reconhecidas.add(gravado.id);
          parcelas.push(
            gravado
              ? {
                  ...parcelaPaga(gravado, false),
                  numero: m.numero,
                  mes: m.mes,
                  baseCheia: valores.baseCheia,
                  valorMudouDepoisDePagar: arredondar(gravado.pagamento.base) !== valores.base,
                }
              : {
                  numero: m.numero,
                  mes: m.mes,
                  ...valores,
                  percentual,
                  valor: calcularComissao(valores.base, percentual),
                  naoSeAplicaMais: false,
                  valorMudouDepoisDePagar: false,
                }
          );
        }
      }
      // Parcelas pagas que não existem mais no cálculo de hoje.
      for (const gravado of gravadas) {
        if (!reconhecidas.has(gravado.id)) parcelas.push(parcelaPaga(gravado, fechado));
      }

      if (parcelas.length === 0) {
        if (fechado && ajuste === 0) {
          zeradas.push({ chave: c.chave, beneficiarioNome: c.beneficiarioNome, papel: c.papel });
        }
        continue;
      }
      linhas.push({
        clienteId: cliente.id,
        chave: c.chave,
        papel: c.papel,
        beneficiarioChave: c.beneficiarioChave,
        beneficiarioNome: c.beneficiarioNome,
        percentual,
        percentualProprio: ajuste !== undefined,
        parcelas: parcelas.sort((a, b) => a.mes - b.mes || a.numero - b.numero),
      });
    }

    for (const [chave, pagas] of pagos) {
      linhas.push(
        linhaDosPagamentos(cliente.id, chave, pagas, registro?.percentuais?.[chave] !== undefined, fechado)
      );
    }

    contratos.push({
      clienteId: cliente.id,
      razaoSocial: cliente.razaoSocial,
      vendedorId: cliente.vendedorId,
      vendedorNome: nomeVendedor(cliente.vendedorId),
      semVendedor: cliente.semVendedor === true,
      dataFechamento: cliente.dataFechamento ?? null,
      inicioServico: cliente.inicioServico,
      fimServico: cliente.inicioServico ? cliente.fimServico : undefined,
      // O do 1º mês: continua informativo depois que produtos são liberados.
      valorMensal: meses[0]?.fatias.reduce((total, f) => total + f.item.valorMensal, 0) ?? 0,
      totalMeses,
      // Com a data final do serviço, o prazo dos produtos não é usado.
      semPrazo: !(cliente.inicioServico && cliente.fimServico) && itens.some((i) => i.semPrazo),
      situacao: fechado ? "ativo" : cliente.cancelado ? "cancelado" : "reaberto",
      veioPelaAgencia,
      linhas: ordenarLinhas(linhas),
      zeradas,
      ordem: cliente.inicioServico ?? cliente.dataFechamento ?? cliente.criadoEm,
    });
  }

  // Pagamentos de fichas que já não existem.
  for (const [clienteId, registro] of Object.entries(registros)) {
    const pagos = pagamentosPorChave(registro);
    if (vistos.has(clienteId) || pagos.length === 0) continue;
    const primeiro = pagos[0][1][0].pagamento;
    contratos.push({
      clienteId,
      razaoSocial: primeiro.razaoSocial,
      vendedorId: primeiro.vendedorId,
      vendedorNome: primeiro.vendedorNome,
      semVendedor: false,
      dataFechamento: null,
      valorMensal: 0,
      totalMeses: primeiro.totalParcelas,
      semPrazo: false,
      situacao: "excluido",
      veioPelaAgencia: registro.agencia === true,
      linhas: ordenarLinhas(
        pagos.map(([chave, pagas]) =>
          linhaDosPagamentos(clienteId, chave, pagas, registro.percentuais?.[chave] !== undefined, false)
        )
      ),
      zeradas: [],
      ordem: primeiro.em,
    });
  }

  // Mais recentes primeiro.
  return contratos.sort((a, b) => b.ordem - a.ordem).map(({ ordem: _ordem, ...contrato }) => contrato);
}

// ---------- visão de cada pessoa ----------

// As linhas que cada pessoa (usuário do app) pode ver: só as comissões em que
// ela é a beneficiária — quem fechou a venda ou quem recebe em todos os
// contratos. Estabelecimentos e agência não são usuários, não entram aqui.
// A chave do resultado é o id do documento: "<clienteId>_<chave>".
export function projetarLinhasDosVendedores(contratos: ContratoComissao[]): Record<string, ProjecaoLinha> {
  const projecao: Record<string, ProjecaoLinha> = {};
  for (const contrato of contratos) {
    const periodo = periodoDeServico(contrato);
    for (const linha of contrato.linhas) {
      if (!linha.beneficiarioChave.startsWith("p_")) continue;
      const aberta = linha.parcelas.find((p) => !p.pagamento);
      const referencia = aberta ?? linha.parcelas[linha.parcelas.length - 1];
      projecao[`${linha.clienteId}_${linha.chave}`] = {
        base: referencia.base,
        percentual: referencia.percentual,
        valor: referencia.valor,
        paga: !aberta,
        pagaEm: referencia.pagamento?.em ?? null,
        vendedorId: linha.beneficiarioChave.slice(2),
        clienteId: linha.clienteId,
        chave: linha.chave,
        razaoSocial: contrato.razaoSocial,
        vendedorNome: contrato.semVendedor ? "" : contrato.vendedorNome,
        papel: linha.papel,
        totalParcelas: contrato.totalMeses,
        dataFechamento: contrato.dataFechamento,
        ...(periodo ? { periodoServico: periodo } : {}),
        situacao: contrato.situacao,
        parcelas: linha.parcelas.map((p) => ({
          numero: p.numero,
          mes: p.mes,
          base: p.base,
          ...(p.proporcional ? { baseCheia: p.baseCheia, proporcional: p.proporcional } : {}),
          percentual: p.percentual,
          valor: p.valor,
          paga: Boolean(p.pagamento),
          pagaEm: p.pagamento?.em ?? null,
        })),
      };
    }
  }
  return projecao;
}

// ---------- resumo e previsão ----------

export type ResumoBeneficiario = Totais & {
  chave: string;
  nome: string;
  papeis: PapelComissao[];
  contratos: number;
};

// Quanto cada pessoa/entidade tem a receber, a vencer e já recebeu.
export function resumirPorBeneficiario(linhas: LinhaComissao[]): ResumoBeneficiario[] {
  const mapa = new Map<string, ResumoBeneficiario & { ids: Set<string> }>();
  for (const l of linhas) {
    let r = mapa.get(l.beneficiarioChave);
    if (!r) {
      r = {
        chave: l.beneficiarioChave,
        nome: l.beneficiarioNome,
        papeis: [],
        contratos: 0,
        aPagar: 0,
        previsto: 0,
        pago: 0,
        ids: new Set(),
      };
      mapa.set(l.beneficiarioChave, r);
    }
    if (!r.papeis.includes(l.papel)) r.papeis.push(l.papel);
    r.ids.add(l.clienteId);
    r.contratos = r.ids.size;
    const totais = totaisDasParcelas(l.parcelas);
    r.aPagar = arredondar(r.aPagar + totais.aPagar);
    r.previsto = arredondar(r.previsto + totais.previsto);
    r.pago = arredondar(r.pago + totais.pago);
  }
  return Array.from(mapa.values())
    .map(({ ids: _ids, ...resumo }) => resumo)
    .sort((a, b) => b.aPagar + b.previsto - (a.aPagar + a.previsto) || a.nome.localeCompare(b.nome, "pt-BR"));
}

export type MesPrevisao = {
  mes: number;
  total: number;
  pago: number;
  aberto: number;
  beneficiarios: { chave: string; nome: string; total: number; pago: number }[];
};

// Mês a mês, até o fim de cada contrato: quanto de comissão cai em cada mês.
export function preverPorMes(linhas: LinhaComissao[]): MesPrevisao[] {
  const meses = new Map<number, MesPrevisao>();
  for (const linha of linhas) {
    for (const p of linha.parcelas) {
      let m = meses.get(p.mes);
      if (!m) {
        m = { mes: p.mes, total: 0, pago: 0, aberto: 0, beneficiarios: [] };
        meses.set(p.mes, m);
      }
      let b = m.beneficiarios.find((x) => x.chave === linha.beneficiarioChave);
      if (!b) {
        b = { chave: linha.beneficiarioChave, nome: linha.beneficiarioNome, total: 0, pago: 0 };
        m.beneficiarios.push(b);
      }
      m.total = arredondar(m.total + p.valor);
      b.total = arredondar(b.total + p.valor);
      if (p.pagamento) {
        m.pago = arredondar(m.pago + p.valor);
        b.pago = arredondar(b.pago + p.valor);
      } else {
        m.aberto = arredondar(m.aberto + p.valor);
      }
    }
  }
  const lista = Array.from(meses.values()).sort((a, b) => a.mes - b.mes);
  lista.forEach((m) => m.beneficiarios.sort((a, b) => b.total - a.total));
  return lista;
}

const ROTULO_ESTADO: Record<EstadoParcela, string> = {
  paga: "Paga",
  apagar: "A pagar",
  prevista: "Prevista",
};

// Planilha da previsão, em três abas: resumo por quem recebe, os contratos com
// os meses lado a lado e cada parcela. `beneficiario` limita o relatório a uma
// pessoa/entidade.
export function montarRelatorioPrevisao(
  contratos: ContratoComissao[],
  beneficiario: string | null,
  geradoEm = new Date()
): AbaSinergia[] {
  const entradas = contratos.flatMap((contrato) =>
    contrato.linhas
      .filter((linha) => !beneficiario || linha.beneficiarioChave === beneficiario)
      .map((linha) => ({ contrato, linha }))
  );
  entradas.sort(
    (a, b) =>
      a.linha.beneficiarioNome.localeCompare(b.linha.beneficiarioNome, "pt-BR") ||
      a.contrato.razaoSocial.localeCompare(b.contrato.razaoSocial, "pt-BR")
  );
  const linhas = entradas.map((e) => e.linha);
  const meses = preverPorMes(linhas).map((m) => m.mes);
  const data = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleDateString("pt-BR") : "");
  const nomeDoVendedor = (c: ContratoComissao) => (c.semVendedor ? "Sem vendedor" : c.vendedorNome);

  const geral = totaisDasParcelas(linhas.flatMap((l) => l.parcelas));
  const destaques: Destaque[] = [
    { rotulo: "A pagar", valor: geral.aPagar },
    { rotulo: "Previsto", valor: geral.previsto, cor: "neutra" },
    { rotulo: "Já pago", valor: geral.pago, cor: "verde" },
    { rotulo: "Total", valor: arredondar(geral.aPagar + geral.previsto + geral.pago) },
  ];
  const quem = beneficiario ? linhas[0]?.beneficiarioNome ?? "" : "Todos";
  const subtitulo = `Gerado em ${geradoEm.toLocaleDateString("pt-BR")}  ·  Quem recebe: ${quem}  ·  Por mês de serviço, com pagamento no dia ${DIA_DO_PAGAMENTO} do mês seguinte`;
  const moeda = (titulo: string): ColunaPlanilha => ({ titulo, tipo: "moeda", total: true });

  const resumo: AbaSinergia = {
    nome: "Resumo",
    titulo: "Comissões · Resumo",
    subtitulo,
    destaques,
    colunas: [
      { titulo: "Quem recebe" },
      { titulo: "Como recebe" },
      { titulo: "Contratos", tipo: "inteiro" },
      moeda("A pagar"),
      moeda("Previsto"),
      moeda("Já pago"),
      moeda("Total"),
    ],
    linhas: resumirPorBeneficiario(linhas).map((r) => [
      r.nome,
      r.papeis.map((p) => ROTULO_PAPEL[p]).join(" / "),
      r.contratos,
      r.aPagar,
      r.previsto,
      r.pago,
      arredondar(r.aPagar + r.previsto + r.pago),
    ]),
  };

  const porContrato: AbaSinergia = {
    nome: "Por contrato",
    titulo: "Comissões · Mês a mês por contrato",
    subtitulo,
    destaques,
    colunas: [
      { titulo: "Quem recebe" },
      { titulo: "Como recebe" },
      { titulo: "Cliente", quebra: true },
      { titulo: "Vendedor" },
      { titulo: "Fechamento", tipo: "data" },
      { titulo: "Início do serviço", tipo: "data" },
      { titulo: "Fim do serviço", tipo: "data" },
      { titulo: "Parcelas", tipo: "inteiro" },
      { titulo: "% atual", tipo: "percentual" },
      ...meses.map((mes) => moeda(rotuloMes(mes))),
      moeda("Total até o fim"),
      moeda("Já pago"),
      moeda("A pagar"),
      moeda("Previsto"),
    ],
    linhas: entradas.map(({ contrato, linha }) => {
      const totais = totaisDasParcelas(linha.parcelas);
      return [
        linha.beneficiarioNome,
        ROTULO_PAPEL[linha.papel],
        contrato.razaoSocial,
        nomeDoVendedor(contrato),
        contrato.dataFechamento ?? "",
        contrato.inicioServico ?? "",
        contrato.fimServico ?? "",
        contrato.totalMeses,
        linha.percentual,
        ...meses.map((mes) => {
          const doMes = linha.parcelas.filter((p) => p.mes === mes);
          return doMes.length > 0 ? arredondar(doMes.reduce((t, p) => t + p.valor, 0)) : "";
        }),
        arredondar(totais.aPagar + totais.previsto + totais.pago),
        totais.pago,
        totais.aPagar,
        totais.previsto,
      ];
    }),
  };

  const parcelas: AbaSinergia = {
    nome: "Parcelas",
    titulo: "Comissões · Parcelas",
    subtitulo,
    destaques,
    colunas: [
      { titulo: "Quem recebe" },
      { titulo: "Como recebe" },
      { titulo: "Cliente" },
      { titulo: "Mês" },
      { titulo: "Parcela" },
      { titulo: "Vencimento", tipo: "data" },
      { titulo: "Proporcional" },
      // Somar o valor do contrato entre beneficiários não faz sentido.
      { titulo: "Valor do contrato no mês", tipo: "moeda" },
      { titulo: "%", tipo: "percentual" },
      moeda("Comissão"),
      { titulo: "Situação" },
      { titulo: "Paga em" },
      { titulo: "Paga por" },
    ],
    linhas: entradas.flatMap(({ contrato, linha }) =>
      linha.parcelas.map((p) => [
        linha.beneficiarioNome,
        ROTULO_PAPEL[linha.papel],
        contrato.razaoSocial,
        rotuloMes(p.mes),
        `${p.numero}/${contrato.totalMeses}`,
        vencimentoDaParcela(p.mes),
        p.proporcional ?? "",
        p.base,
        p.percentual,
        p.valor,
        ROTULO_ESTADO[estadoDaParcela(Boolean(p.pagamento), p.mes)],
        data(p.pagamento?.em),
        p.pagamento?.por ?? "",
      ])
    ),
  };

  return [resumo, porContrato, parcelas];
}
