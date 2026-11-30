import {
  PagamentoComissao,
  PapelComissao,
  ProjecaoLinha,
  RegistroComissao,
  RegrasComissao,
  SituacaoContrato,
} from "../services/comissoes";
import { Cliente, ProdutoInteresse, produtoComEstabelecimento } from "../types";
import type { AbaSinergia, ColunaPlanilha, Destaque } from "./xlsxSinergia";

export type { SituacaoContrato };

// Como a comissão funciona: o valor da ficha é MENSAL. Cada mês do contrato
// gera uma parcela de comissão para cada beneficiário, contada a partir da data
// de fechamento. Cada produto conta pelos meses do próprio tempo de contrato.

export type Parcela = {
  numero: number;
  // 1º dia do mês de referência.
  mes: number;
  base: number;
  percentual: number;
  valor: number;
  pagamento?: PagamentoComissao;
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
  valorMensal: number;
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

// Soma meses mantendo o dia (31/01 + 1 mês = 28/02, não 03/03).
export function somarMeses(ms: number, quantidade: number) {
  const d = new Date(ms);
  const alvo = new Date(d.getFullYear(), d.getMonth() + quantidade, 1);
  const ultimoDia = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(d.getDate(), ultimoDia));
  return alvo.getTime();
}

function mesDaParcela(inicio: number, numero: number) {
  const d = new Date(inicio);
  return new Date(d.getFullYear(), d.getMonth() + numero - 1, 1).getTime();
}

export type EstadoParcela = "paga" | "apagar" | "prevista";

// "A pagar": o mês de referência já começou. "Prevista": ainda não chegou.
export function estadoDaParcela(paga: boolean, mes: number, agora = Date.now()): EstadoParcela {
  if (paga) return "paga";
  const hoje = new Date(agora);
  return mes <= new Date(hoje.getFullYear(), hoje.getMonth(), 1).getTime() ? "apagar" : "prevista";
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

// Produtos que contam no mês `numero`: dentro do prazo deles e, se liberados,
// só nos meses que começaram antes da liberação.
function itensDaParcela(itens: Item[], inicio: number, numero: number) {
  return itens.filter(
    (i) =>
      numero <= i.meses && (i.liberadoEm === undefined || somarMeses(inicio, numero - 1) < i.liberadoEm)
  );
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

function parcelaPaga(pagamento: PagamentoComissao, naoSeAplicaMais: boolean): Parcela {
  return {
    numero: pagamento.parcela,
    mes: pagamento.mes,
    base: pagamento.base,
    percentual: pagamento.percentual,
    valor: pagamento.valor,
    pagamento,
    naoSeAplicaMais,
    valorMudouDepoisDePagar: false,
  };
}

// Linha feita só do que foi pago (beneficiário que saiu das regras, agência
// desmarcada, contrato marcado "sem vendedor", ficha excluída...).
function linhaDosPagamentos(
  clienteId: string,
  chave: string,
  pagas: PagamentoComissao[],
  percentualProprio: boolean,
  naoSeAplicaMais: boolean
): LinhaComissao {
  const ordenadas = [...pagas].sort((a, b) => a.parcela - b.parcela);
  const ultima = ordenadas[ordenadas.length - 1];
  return {
    clienteId,
    chave,
    papel: ultima.papel,
    beneficiarioChave: ultima.beneficiarioChave,
    beneficiarioNome: ultima.beneficiarioNome,
    percentual: ultima.percentual,
    percentualProprio,
    parcelas: ordenadas.map((p) => parcelaPaga(p, naoSeAplicaMais)),
  };
}

function pagamentosPorChave(registro: RegistroComissao | undefined) {
  return Object.entries(registro?.pagamentos ?? {})
    .map(([chave, porParcela]) => [chave, Object.values(porParcela)] as const)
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
    const inicio = cliente.dataFechamento ?? cliente.criadoEm;
    const totalMeses = Math.max(0, ...itens.map((i) => i.meses));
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
      const pagas = new Map((pagos.get(c.chave) ?? []).map((p) => [p.parcela, p]));
      pagos.delete(c.chave);
      const parcelas: Parcela[] = [];

      if (fechado && percentual > 0) {
        for (let numero = 1; numero <= totalMeses; numero++) {
          const base = itensDaParcela(itens, inicio, numero)
            .filter(c.conta)
            .reduce((total, i) => total + i.valorMensal, 0);
          if (base <= 0) continue;
          const pagamento = pagas.get(numero);
          pagas.delete(numero);
          parcelas.push(
            pagamento
              ? {
                  ...parcelaPaga(pagamento, false),
                  numero,
                  valorMudouDepoisDePagar: arredondar(pagamento.base) !== arredondar(base),
                }
              : {
                  numero,
                  mes: mesDaParcela(inicio, numero),
                  base: arredondar(base),
                  percentual,
                  valor: calcularComissao(base, percentual),
                  naoSeAplicaMais: false,
                  valorMudouDepoisDePagar: false,
                }
          );
        }
      }
      // Parcelas pagas que não existem mais no cálculo de hoje.
      for (const pagamento of pagas.values()) parcelas.push(parcelaPaga(pagamento, fechado));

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
        parcelas: parcelas.sort((a, b) => a.numero - b.numero),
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
      // O do 1º mês: continua informativo depois que produtos são liberados.
      valorMensal: itensDaParcela(itens, inicio, 1).reduce((total, i) => total + i.valorMensal, 0),
      totalMeses,
      semPrazo: itens.some((i) => i.semPrazo),
      situacao: fechado ? "ativo" : cliente.cancelado ? "cancelado" : "reaberto",
      veioPelaAgencia,
      linhas: ordenarLinhas(linhas),
      zeradas,
      ordem: inicio,
    });
  }

  // Pagamentos de fichas que já não existem.
  for (const [clienteId, registro] of Object.entries(registros)) {
    const pagos = pagamentosPorChave(registro);
    if (vistos.has(clienteId) || pagos.length === 0) continue;
    const primeiro = pagos[0][1][0];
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
        situacao: contrato.situacao,
        parcelas: linha.parcelas.map((p) => ({
          numero: p.numero,
          mes: p.mes,
          base: p.base,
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
  const subtitulo = `Gerado em ${geradoEm.toLocaleDateString("pt-BR")}  ·  Quem recebe: ${quem}  ·  Valores mensais até o fim de cada contrato`;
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
      { titulo: "Cliente" },
      { titulo: "Vendedor" },
      { titulo: "Fechamento" },
      { titulo: "Meses", tipo: "inteiro" },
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
        data(contrato.dataFechamento),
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
      moeda("Valor do contrato no mês"),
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
        p.base,
        p.percentual,
        p.valor,
        ROTULO_ESTADO[estadoDaParcela(Boolean(p.pagamento), p.mes)],
        data(p.pagamento?.em),
        p.pagamento?.por ?? "",
      ])
    ),
  };
  // Somar o valor do contrato entre beneficiários não faz sentido.
  parcelas.colunas[5].total = false;

  return [resumo, porContrato, parcelas];
}
