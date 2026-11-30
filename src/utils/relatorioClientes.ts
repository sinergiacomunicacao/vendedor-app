import {
  Cliente,
  ESTAGIOS,
  Estagio,
  estabelecimentosDoCliente,
  labelPrazo,
  normalizarProdutoInteresse,
  statusDesconto,
  valorTotalCliente,
} from "../types";
import { formatarPercentual } from "./format";
import type { AbaSinergia } from "./xlsxSinergia";

export function labelEstagio(estagio: Estagio) {
  return ESTAGIOS.find((e) => e.id === estagio)?.label ?? estagio;
}

function rotuloDesconto(cliente: Cliente) {
  const status = statusDesconto(cliente);
  if (status === "nenhum") return "Sem desconto";
  if (status === "pendente") return "Pendente de aprovação";
  const data = cliente.descontoAprovadoEm
    ? ` em ${new Date(cliente.descontoAprovadoEm).toLocaleDateString("pt-BR")}`
    : "";
  return `Aprovado por ${cliente.descontoAprovadoPor || "gestor"}${data}`;
}

// Um produto por linha dentro da célula.
function produtos(cliente: Cliente) {
  return cliente.produtosInteresse
    .map(normalizarProdutoInteresse)
    .map((p) => {
      const qtd = p.quantidade > 1 ? ` ×${p.quantidade}` : "";
      const detalhe = [
        p.descontoDescricao,
        p.prazoMeses ? labelPrazo(p.prazoMeses) : "",
        p.descontoPercentual ? `-${formatarPercentual(p.descontoPercentual)}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `${p.nome}${qtd}${detalhe ? ` (${detalhe})` : ""}`;
    })
    .join("\n");
}

function arredondar(valor: number) {
  return Math.round(valor * 100) / 100;
}

// Planilha "Relatório de clientes", na identidade da Sinergia. `filtros`
// descreve o que foi selecionado na tela (aparece no subtítulo).
export function montarRelatorioClientes(
  clientes: Cliente[],
  nomeVendedor: (id: string) => string,
  filtros: string,
  geradoEm = new Date()
): AbaSinergia[] {
  const fechados = clientes.filter((c) => c.estagio === "fechado" && !c.cancelado);
  const somar = (lista: Cliente[]) =>
    arredondar(lista.reduce((t, c) => t + valorTotalCliente(c.produtosInteresse), 0));

  return [
    {
      nome: "Clientes",
      titulo: "Relatório de clientes",
      subtitulo: `Gerado em ${geradoEm.toLocaleDateString("pt-BR")}  ·  ${filtros}`,
      destaques: [
        { rotulo: "Clientes", valor: clientes.length, inteiro: true },
        { rotulo: "Contratos fechados", valor: fechados.length, inteiro: true },
        { rotulo: "Valor mensal", valor: somar(clientes), cor: "neutra" },
        { rotulo: "Mensal fechado", valor: somar(fechados), cor: "verde" },
      ],
      colunas: [
        { titulo: "Razão Social", quebra: true },
        { titulo: "Responsável", quebra: true },
        { titulo: "CNPJ" },
        { titulo: "Telefone" },
        { titulo: "Email" },
        { titulo: "Estabelecimento", quebra: true },
        { titulo: "Produtos de Interesse", quebra: true },
        { titulo: "Valor Mensal", tipo: "moeda", total: true },
        { titulo: "Desconto", quebra: true },
        { titulo: "Estágio" },
        { titulo: "Data de Fechamento", tipo: "data" },
        { titulo: "Início do Serviço", tipo: "data" },
        { titulo: "Fim do Serviço", tipo: "data" },
        { titulo: "Observações", quebra: true },
        { titulo: "Cancelado" },
        { titulo: "Motivo do Cancelamento", quebra: true },
        { titulo: "Vendedor", quebra: true },
        { titulo: "Data de Cadastro", tipo: "data" },
      ],
      linhas: clientes.map((cliente) => [
        cliente.razaoSocial,
        cliente.responsavel ?? "",
        cliente.cnpj,
        cliente.telefone,
        cliente.email,
        estabelecimentosDoCliente(cliente)
          .map((e) => e.nome)
          .join("\n"),
        produtos(cliente),
        arredondar(valorTotalCliente(cliente.produtosInteresse)),
        rotuloDesconto(cliente),
        labelEstagio(cliente.estagio ?? "contato"),
        cliente.dataFechamento ?? "",
        cliente.inicioServico ?? "",
        cliente.fimServico ?? "",
        cliente.observacoes ?? "",
        cliente.cancelado ? "Sim" : "Não",
        cliente.motivoCancelamento ?? "",
        `${nomeVendedor(cliente.vendedorId)}${cliente.semVendedor ? " (sem comissão de vendedor)" : ""}`,
        cliente.criadoEm,
      ]),
    },
  ];
}
