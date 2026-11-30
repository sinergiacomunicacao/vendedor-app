import { formatarPercentual } from "../utils/format";

export type Estagio = "contato" | "reuniao" | "fechado" | "perdido";

export const ESTAGIOS: { id: Estagio; label: string }[] = [
  { id: "contato", label: "Contato feito" },
  { id: "reuniao", label: "Reunião marcada" },
  { id: "fechado", label: "Contrato fechado" },
  { id: "perdido", label: "Perdido" },
];

// Espelho público e minimalista de Cliente — usado pela lista "Empresas
// atendidas", visível para qualquer vendedor autenticado (não só o dono ou
// o gestor), para evitar que dois vendedores abordem a mesma empresa sem
// saber. De propósito não carrega telefone/email/produtos/valores: só o
// necessário para identificar a empresa e quem já a atendeu.
export type EmpresaAtendida = {
  id: string;
  razaoSocial: string;
  cnpj: string;
  vendedorId: string;
  vendedorNome: string;
  criadoEm: number;
};

// Desconto padrão que o vendedor escolhe por produto. `meses` é opcional: só
// quando existe o app calcula o vencimento do contrato (e libera a tela de
// volta pro estoque). Guardado na coleção `prazosContrato` por histórico.
export type DescontoPadrao = {
  id: string;
  descricao: string;
  descontoPercentual: number;
  meses?: number;
};

export type ProdutoInteresse = {
  id: string;
  nome: string;
  quantidade: number;
  valorUnitario: number;
  prazoMeses?: number;
  descontoPercentual?: number;
  // Cópia do desconto padrão escolhido: o cliente mantém o que foi negociado
  // mesmo que o gestor edite ou apague o desconto padrão depois.
  descontoId?: string;
  descontoDescricao?: string;
  // Cada produto carrega o próprio estabelecimento — permite que um cliente
  // tenha interesse em anunciar em mais de um estabelecimento ao mesmo tempo.
  // Ausente em registros antigos (formato de um único estabelecimento por
  // cliente); nesse caso cai no fallback de Cliente.estabelecimento(Id).
  estabelecimentoId?: string;
  estabelecimentoNome?: string;
};

type ProdutoInteresseAntigo = {
  id: string;
  nome: string;
  quantidade?: number;
  valorUnitario?: number;
  prazoMeses?: number;
  descontoPercentual?: number;
  descontoId?: string;
  descontoDescricao?: string;
  estabelecimentoId?: string;
  estabelecimentoNome?: string;
};

export type Cliente = {
  id: string;
  vendedorId: string;
  cnpj: string;
  razaoSocial: string;
  responsavel?: string;
  telefone: string;
  email: string;
  produtosInteresse: (ProdutoInteresseAntigo | string)[];
  // Legado: registros criados antes do suporte a múltiplos estabelecimentos.
  // Novos clientes não gravam mais esses dois campos — o estabelecimento de
  // cada produto vive em ProdutoInteresse.estabelecimentoId/estabelecimentoNome.
  estabelecimento?: string;
  estabelecimentoId?: string;
  estagio?: Estagio;
  observacoes?: string;
  cancelado?: boolean;
  motivoCancelamento?: string;
  canceladoEm?: number;
  dataFechamento?: number;
  // Período de prestação do serviço (meia-noite do dia; o fim é o último dia).
  // Com o início preenchido, a cobrança passa a ser por mês do calendário
  // (proporcional no primeiro e no último), e ele vale no lugar da data de
  // fechamento; o fim vale no lugar dos meses de cada produto.
  inicioServico?: number;
  fimServico?: number;
  // Aprovação de desconto pelo gestor. Ausente = nenhum desconto aprovado
  // (pendente, se o cliente tiver algum produto com desconto). Só o gestor
  // consegue gravar esses campos (firestore.rules); o vendedor só consegue
  // removê-los, o que acontece quando ele muda prazo/desconto de um produto.
  descontoAprovadoEm?: number;
  descontoAprovadoPor?: string;
  descontoAprovadoPorId?: string;
  // Contrato sem vendedor: não gera comissão de vendedor. Só o gestor grava
  // (firestore.rules).
  semVendedor?: boolean;
  // Produtos já liberados (voltaram ao estoque). Ficam guardados porque os
  // meses anteriores à liberação continuam contando para a comissão.
  produtosLiberados?: ProdutoLiberado[];
  criadoEm: number;
};

export type ProdutoLiberado = ProdutoInteresse & { liberadoEm: number };

// O Firestore recusa campos `undefined`; use antes de regravar um produto que
// passou por normalizarProdutoInteresse().
export function semCamposVazios<T extends object>(objeto: T): T {
  return Object.fromEntries(Object.entries(objeto).filter(([, valor]) => valor !== undefined)) as T;
}

export function normalizarProdutoInteresse(item: ProdutoInteresseAntigo | string): ProdutoInteresse {
  if (typeof item === "string") {
    return { id: item, nome: item, quantidade: 1, valorUnitario: 0 };
  }
  return {
    id: item.id,
    nome: item.nome,
    quantidade: item.quantidade ?? 1,
    valorUnitario: item.valorUnitario ?? 0,
    prazoMeses: item.prazoMeses,
    descontoPercentual: item.descontoPercentual,
    descontoId: item.descontoId,
    descontoDescricao: item.descontoDescricao,
    estabelecimentoId: item.estabelecimentoId,
    estabelecimentoNome: item.estabelecimentoNome,
  };
}

export function labelPrazo(meses: number) {
  return meses === 1 ? "1 mês" : `${meses} meses`;
}

// Nome do desconto padrão nos botões de escolha. Registros antigos não têm
// descrição, então cai no prazo ("12 meses").
export function nomeDescontoPadrao(d: Pick<DescontoPadrao, "descricao" | "meses">) {
  const descricao = d.descricao?.trim();
  if (descricao && d.meses) return `${descricao} · ${labelPrazo(d.meses)}`;
  if (descricao) return descricao;
  if (d.meses) return labelPrazo(d.meses);
  return "Desconto";
}

// Texto do desconto aplicado a um produto do cliente (ficha do cliente).
// Vazio quando o produto não tem desconto nem prazo.
export function resumoDescontoProduto(p: ProdutoInteresse): string {
  const partes: string[] = [];
  if (p.descontoDescricao) partes.push(p.descontoDescricao);
  if (p.prazoMeses) partes.push(`Contrato: ${labelPrazo(p.prazoMeses)}`);
  if (p.descontoPercentual) partes.push(`${formatarPercentual(p.descontoPercentual)} de desconto`);
  return partes.join(" · ");
}

export function valorTotalCliente(produtosInteresse: (ProdutoInteresseAntigo | string)[]): number {
  return produtosInteresse
    .map(normalizarProdutoInteresse)
    .reduce((total, p) => total + p.quantidade * p.valorUnitario, 0);
}

// Uma linha de produto sem estabelecimento próprio (registro antigo) herda o
// único estabelecimento que o cliente tinha antes de existir multi-seleção.
export function produtoComEstabelecimento(
  item: ProdutoInteresseAntigo | string,
  cliente: Pick<Cliente, "estabelecimento" | "estabelecimentoId">
): ProdutoInteresse {
  const produto = normalizarProdutoInteresse(item);
  return {
    ...produto,
    estabelecimentoId: produto.estabelecimentoId || cliente.estabelecimentoId || "",
    estabelecimentoNome: produto.estabelecimentoNome || cliente.estabelecimento || "",
  };
}

// Lista de estabelecimentos distintos em que o cliente tem interesse —
// usada em telas/filtros que precisam exibir ou comparar o conjunto todo.
export function estabelecimentosDoCliente(cliente: Cliente): { id: string; nome: string }[] {
  const vistos = new Map<string, string>();
  cliente.produtosInteresse
    .map((item) => produtoComEstabelecimento(item, cliente))
    .forEach((p) => {
      if (p.estabelecimentoId) vistos.set(p.estabelecimentoId, p.estabelecimentoNome || "");
    });
  return Array.from(vistos, ([id, nome]) => ({ id, nome }));
}

// Produtos de interesse agrupados por estabelecimento, na ordem em que os
// estabelecimentos aparecem — usado pra mostrar a ficha do cliente organizada.
export function produtosPorEstabelecimento(
  cliente: Cliente
): { estabelecimentoId: string; estabelecimentoNome: string; produtos: ProdutoInteresse[] }[] {
  const grupos = new Map<string, { estabelecimentoNome: string; produtos: ProdutoInteresse[] }>();
  cliente.produtosInteresse
    .map((item) => produtoComEstabelecimento(item, cliente))
    .forEach((p) => {
      const id = p.estabelecimentoId || "";
      if (!grupos.has(id)) grupos.set(id, { estabelecimentoNome: p.estabelecimentoNome || "", produtos: [] });
      grupos.get(id)!.produtos.push(p);
    });
  return Array.from(grupos, ([estabelecimentoId, g]) => ({ estabelecimentoId, ...g }));
}

// Soma meses mantendo o dia (31/01 + 1 mês = 28/02, não 03/03).
export function somarMeses(ms: number, quantidade: number) {
  const d = new Date(ms);
  const alvo = new Date(d.getFullYear(), d.getMonth() + quantidade, 1);
  const ultimoDia = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(d.getDate(), ultimoDia));
  return alvo.getTime();
}

// Último dia de um serviço de N meses (01/12 + 3 meses termina em 28/02).
export function ultimoDiaDoPrazo(inicio: number, meses: number) {
  const d = new Date(somarMeses(inicio, meses));
  d.setDate(d.getDate() - 1);
  return d.getTime();
}

// Quantos dias faltam pro vencimento: o fim do serviço informado na ficha; sem
// ele, o início do serviço mais o prazo em meses; sem datas de serviço, a data
// de fechamento mais o prazo. Retorna null quando não dá pra calcular.
function diasParaVencimentoDoPrazo(cliente: Cliente, prazoMeses: number): number | null {
  const { inicioServico, fimServico, dataFechamento } = cliente;
  let vencimento: Date;
  if (inicioServico) {
    if (cliente.estagio !== "fechado" || cliente.cancelado) return null;
    if (!fimServico && prazoMeses <= 0) return null;
    vencimento = new Date(fimServico ?? ultimoDiaDoPrazo(inicioServico, prazoMeses));
  } else {
    if (!dataFechamento || prazoMeses <= 0) return null;
    vencimento = new Date(somarMeses(dataFechamento, prazoMeses));
  }

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  vencimento.setHours(0, 0, 0, 0);

  return Math.round((vencimento.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
}

// Quantos dias faltam pro fim do contrato (considera o maior prazo entre os
// produtos do cliente) — usado no alerta resumido do card do cliente. Retorna
// null quando não dá pra calcular ou quando não há mais produto na ficha.
export function diasParaVencimento(cliente: Cliente): number | null {
  if (cliente.produtosInteresse.length === 0) return null;
  const maiorPrazoMeses = cliente.produtosInteresse
    .map(normalizarProdutoInteresse)
    .reduce((maior, p) => (p.prazoMeses && p.prazoMeses > maior ? p.prazoMeses : maior), 0);
  return diasParaVencimentoDoPrazo(cliente, maiorPrazoMeses);
}

// Igual à anterior, mas para um único produto do cliente — sem data final na
// ficha, cada produto vence pelo próprio prazo.
export function diasParaVencimentoProduto(cliente: Cliente, produto: ProdutoInteresse): number | null {
  return diasParaVencimentoDoPrazo(cliente, produto.prazoMeses ?? 0);
}

// "01/12/2026 a 28/02/2027", "a partir de ..." ou "até ...". Vazio sem datas.
export function periodoDeServico(cliente: Pick<Cliente, "inicioServico" | "fimServico">): string {
  const data = (ms: number) => new Date(ms).toLocaleDateString("pt-BR");
  const { inicioServico, fimServico } = cliente;
  if (inicioServico && fimServico) return `${data(inicioServico)} a ${data(fimServico)}`;
  if (inicioServico) return `a partir de ${data(inicioServico)}`;
  if (fimServico) return `até ${data(fimServico)}`;
  return "";
}

export type StatusDesconto = "nenhum" | "pendente" | "aprovado";

// Cliente cancelado não conta: o desconto dele já não vale para ninguém.
export function clienteTemDesconto(cliente: Cliente): boolean {
  if (cliente.cancelado) return false;
  return cliente.produtosInteresse
    .map(normalizarProdutoInteresse)
    .some((p) => (p.descontoPercentual ?? 0) > 0);
}

export function statusDesconto(cliente: Cliente): StatusDesconto {
  if (!clienteTemDesconto(cliente)) return "nenhum";
  return cliente.descontoAprovadoEm ? "aprovado" : "pendente";
}

// Verdadeiro quando `novos` traz algum desconto que não estava aprovado em
// `originais` (produto/prazo/percentual novos ou diferentes). Mudar só a
// quantidade, ou remover linhas, não invalida a aprovação.
export function descontoNovoOuAlterado(
  originais: ProdutoInteresse[],
  novos: ProdutoInteresse[]
): boolean {
  const chave = (p: ProdutoInteresse) =>
    `${p.estabelecimentoId || ""}::${p.id}|${p.prazoMeses ?? 0}|${p.descontoPercentual ?? 0}`;
  const aprovados = new Set(
    originais.filter((p) => (p.descontoPercentual ?? 0) > 0).map(chave)
  );
  return novos
    .filter((p) => (p.descontoPercentual ?? 0) > 0)
    .some((p) => !aprovados.has(chave(p)));
}
