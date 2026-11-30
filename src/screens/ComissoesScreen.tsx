import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useAuth } from "../contexts/AuthContext";
import { useDadosComissao } from "../hooks/useDadosComissao";
import {
  definirAgencia,
  definirPercentualDaComissao,
  desfazerParcelaPaga,
  marcarParcelaPaga,
  RegrasComissao,
  salvarRegras,
} from "../services/comissoes";
import { colors } from "../theme/colors";
import {
  chaveDoMes,
  comissaoPorMes,
  ContratoComissao,
  estadoDaParcela,
  EstadoParcela,
  LinhaComissao,
  montarRelatorioPrevisao,
  Parcela,
  preverPorMes,
  MesPrevisao,
  resumirPorBeneficiario,
  ResumoBeneficiario,
  ROTULO_PAPEL,
  rotuloMes,
  SituacaoContrato,
  totaisDasParcelas,
  vencimentoDaParcela,
} from "../utils/comissoes";
import { periodoDeServico } from "../types";
import { showAlert } from "../utils/alert";
import { formatarMoeda, formatarPercentual } from "../utils/format";
import { exportarPlanilhaSinergia } from "../utils/planilha";

type Aba = "resumo" | "contratos" | "previsao" | "regras";
type FiltroStatus = "todas" | EstadoParcela;

const ABAS: { id: Aba; label: string }[] = [
  { id: "resumo", label: "Resumo" },
  { id: "contratos", label: "Contratos" },
  { id: "previsao", label: "Previsão" },
  { id: "regras", label: "Regras" },
];

const ROTULO_SITUACAO: Record<SituacaoContrato, string> = {
  ativo: "",
  cancelado: "Contrato cancelado: só aparece o que já foi pago",
  reaberto: "Saiu de \"Contrato fechado\": só aparece o que já foi pago",
  excluido: "Ficha excluída",
};

function data(ms: number) {
  return new Date(ms).toLocaleDateString("pt-BR");
}

// "7,5" ou "7.5" -> 7.5. Vazio vale 0. Devolve null se for inválido ou fora de 0–100.
function lerPercentual(texto: string): number | null {
  const limpo = texto.trim().replace(",", ".");
  if (!limpo) return 0;
  const numero = Number(limpo);
  if (Number.isNaN(numero) || numero < 0 || numero > 100) return null;
  return numero;
}

function textoPercentual(valor: number | undefined) {
  return valor === undefined ? "" : String(valor).replace(".", ",");
}

type FormularioRegras = {
  vendedor: string;
  fixos: { vendedorId: string; nome: string; percentual: string }[];
  estabelecimentos: Record<string, string>;
  agenciaNome: string;
  agencia: string;
};

function paraFormulario(regras: RegrasComissao): FormularioRegras {
  return {
    vendedor: textoPercentual(regras.vendedorPercentual),
    fixos: regras.fixos.map((f) => ({
      vendedorId: f.vendedorId,
      nome: f.nome,
      percentual: textoPercentual(f.percentual),
    })),
    estabelecimentos: Object.fromEntries(
      Object.entries(regras.estabelecimentos).map(([id, p]) => [id, textoPercentual(p)])
    ),
    agenciaNome: regras.agenciaNome,
    agencia: textoPercentual(regras.agenciaPercentual),
  };
}

function estadoDe(p: Parcela) {
  return estadoDaParcela(Boolean(p.pagamento), p.mes);
}

export default function ComissoesScreen() {
  const { user } = useAuth();
  const { vendedores, estabelecimentos, regras, regrasCarregadas, clientesCarregados, contratos } =
    useDadosComissao(true);
  const carregando = !clientesCarregados;

  const [aba, setAba] = useState<Aba>("resumo");
  const [beneficiarioFiltro, setBeneficiarioFiltro] = useState<string | null>(null);
  const [status, setStatus] = useState<FiltroStatus>("todas");
  const [abertas, setAbertas] = useState<string[]>([]);
  const [exportando, setExportando] = useState(false);

  // Ajuste de percentual de uma comissão (uma por vez): "<clienteId>|<chave>".
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [percentualEdicao, setPercentualEdicao] = useState("");
  const [erroEdicao, setErroEdicao] = useState("");

  const [form, setForm] = useState<FormularioRegras | null>(null);
  const [erroRegras, setErroRegras] = useState("");
  const [mensagemRegras, setMensagemRegras] = useState("");
  const [salvandoRegras, setSalvandoRegras] = useState(false);

  // O formulário de regras parte do que está salvo, uma vez só.
  useEffect(() => {
    if (regrasCarregadas && form === null) setForm(paraFormulario(regras));
  }, [regrasCarregadas, form, regras]);

  const todasLinhas = useMemo(() => contratos.flatMap((c) => c.linhas), [contratos]);
  const resumo = useMemo(() => resumirPorBeneficiario(todasLinhas), [todasLinhas]);

  const doBeneficiario = useMemo(
    () => todasLinhas.filter((l) => !beneficiarioFiltro || l.beneficiarioChave === beneficiarioFiltro),
    [todasLinhas, beneficiarioFiltro]
  );
  const totais = useMemo(() => totaisDasParcelas(doBeneficiario.flatMap((l) => l.parcelas)), [doBeneficiario]);
  const previsao = useMemo(() => preverPorMes(doBeneficiario), [doBeneficiario]);

  const contratosVisiveis = useMemo(() => {
    const semFiltros = !beneficiarioFiltro && status === "todas";
    const resultado: { contrato: ContratoComissao; linhas: LinhaComissao[] }[] = [];
    for (const contrato of contratos) {
      const linhas = contrato.linhas.filter(
        (l) =>
          (!beneficiarioFiltro || l.beneficiarioChave === beneficiarioFiltro) &&
          (status === "todas" || l.parcelas.some((p) => estadoDe(p) === status))
      );
      // Contrato fechado sem nenhuma comissão ainda aparece, para dar para
      // marcar "veio pela agência".
      if (linhas.length > 0 || (semFiltros && contrato.situacao === "ativo")) {
        resultado.push({ contrato, linhas });
      }
    }
    return resultado;
  }, [contratos, beneficiarioFiltro, status]);

  function abrirContratosDe(chave: string) {
    setBeneficiarioFiltro(chave);
    setStatus("todas");
    setAba("contratos");
  }

  function idDaLinha(l: LinhaComissao) {
    return `${l.clienteId}|${l.chave}`;
  }

  function alternarMeses(id: string) {
    setAbertas((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));
  }

  function iniciarEdicao(linha: LinhaComissao) {
    setEditandoId(idDaLinha(linha));
    setPercentualEdicao(textoPercentual(linha.percentual || undefined));
    setErroEdicao("");
  }

  async function salvarPercentualDaLinha(linha: LinhaComissao) {
    const percentual = lerPercentual(percentualEdicao);
    if (percentual === null) {
      setErroEdicao("Informe um percentual entre 0 e 100.");
      return;
    }
    try {
      await definirPercentualDaComissao(linha.clienteId, linha.chave, percentual);
      setEditandoId(null);
    } catch {
      setErroEdicao("Não foi possível salvar. Tente novamente.");
    }
  }

  async function usarPercentualDasRegras(clienteId: string, chave: string) {
    try {
      await definirPercentualDaComissao(clienteId, chave, null);
      setEditandoId(null);
    } catch {
      showAlert("Erro", "Não foi possível salvar. Tente novamente.");
    }
  }

  function pagar(contrato: ContratoComissao, linha: LinhaComissao, parcela: Parcela) {
    const futura = estadoDe(parcela) === "prevista";
    showAlert(
      "Marcar mês como pago",
      `Comissão de ${rotuloMes(parcela.mes)} (parcela ${parcela.numero} de ${contrato.totalMeses}): ${formatarMoeda(
        parcela.valor
      )} (${formatarPercentual(parcela.percentual)} de ${formatarMoeda(parcela.base)}${
        parcela.proporcional ? `, proporcional a ${parcela.proporcional}` : ""
      }) para ${linha.beneficiarioNome}, do contrato "${contrato.razaoSocial}"?${
        futura ? `\n\nAtenção: o cliente só paga esse mês em ${data(vencimentoDaParcela(parcela.mes))}.` : ""
      }`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Marcar como pago",
          onPress: async () => {
            try {
              await marcarParcelaPaga(linha.clienteId, linha.chave, chaveDoMes(parcela.mes), {
                em: Date.now(),
                porId: user?.uid ?? "",
                por: user?.displayName ?? "",
                base: parcela.base,
                percentual: parcela.percentual,
                valor: parcela.valor,
                papel: linha.papel,
                beneficiarioChave: linha.beneficiarioChave,
                beneficiarioNome: linha.beneficiarioNome,
                razaoSocial: contrato.razaoSocial,
                vendedorId: contrato.vendedorId,
                vendedorNome: contrato.vendedorNome,
                parcela: parcela.numero,
                totalParcelas: contrato.totalMeses,
                mes: parcela.mes,
              });
            } catch {
              showAlert("Erro", "Não foi possível marcar como pago. Tente novamente.");
            }
          },
        },
      ]
    );
  }

  function desfazer(contrato: ContratoComissao, linha: LinhaComissao, parcela: Parcela) {
    showAlert(
      "Desfazer pagamento",
      `A comissão de ${rotuloMes(parcela.mes)}, ${formatarMoeda(parcela.valor)} de ${
        linha.beneficiarioNome
      } (contrato "${contrato.razaoSocial}"), volta para não paga.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Desfazer",
          style: "destructive",
          onPress: async () => {
            try {
              if (!parcela.registroId) return;
              await desfazerParcelaPaga(linha.clienteId, linha.chave, parcela.registroId);
            } catch {
              showAlert("Erro", "Não foi possível desfazer. Tente novamente.");
            }
          },
        },
      ]
    );
  }

  async function alternarAgencia(contrato: ContratoComissao) {
    const novoValor = !contrato.veioPelaAgencia;
    if (!novoValor && contrato.linhas.some((l) => l.papel === "agencia" && l.parcelas.some((p) => p.pagamento))) {
      showAlert(
        "Comissão da agência já paga",
        "Desfaça os pagamentos da agência antes de desmarcar \"Veio pela agência\"."
      );
      return;
    }
    try {
      await definirAgencia(contrato.clienteId, novoValor);
    } catch {
      showAlert("Erro", "Não foi possível salvar. Tente novamente.");
    }
  }

  async function exportar() {
    // O Resumo não tem filtro na tela, então exporta tudo.
    const daAbaResumo = aba === "resumo";
    setExportando(true);
    try {
      await exportarPlanilhaSinergia(
        `comissoes-sinergia-${new Date().toLocaleDateString("sv-SE")}.xlsx`,
        montarRelatorioPrevisao(contratos, daAbaResumo ? null : beneficiarioFiltro),
        "Exportar comissões"
      );
    } catch {
      showAlert("Erro", "Não foi possível gerar a planilha. Tente novamente.");
    } finally {
      setExportando(false);
    }
  }

  async function handleSalvarRegras() {
    if (!form) return;
    setErroRegras("");
    setMensagemRegras("");
    const vendedorPercentual = lerPercentual(form.vendedor);
    const agenciaPercentual = lerPercentual(form.agencia);
    const fixos = form.fixos.map((f) => ({ ...f, valor: lerPercentual(f.percentual) }));
    const estabelecimentosLidos = Object.entries(form.estabelecimentos).map(([id, texto]) => ({
      id,
      valor: lerPercentual(texto),
    }));
    if (
      vendedorPercentual === null ||
      agenciaPercentual === null ||
      fixos.some((f) => f.valor === null) ||
      estabelecimentosLidos.some((e) => e.valor === null)
    ) {
      setErroRegras("Todos os percentuais devem estar entre 0 e 100.");
      return;
    }
    const novas: RegrasComissao = {
      vendedorPercentual,
      fixos: fixos.map((f) => ({ vendedorId: f.vendedorId, nome: f.nome, percentual: f.valor as number })),
      estabelecimentos: Object.fromEntries(
        estabelecimentosLidos.filter((e) => (e.valor as number) > 0).map((e) => [e.id, e.valor as number])
      ),
      agenciaNome: form.agenciaNome.trim() || "Agência",
      agenciaPercentual,
    };
    setSalvandoRegras(true);
    try {
      await salvarRegras(novas);
      setMensagemRegras("Regras salvas. Os meses ainda não pagos já usam os novos percentuais.");
    } catch {
      setErroRegras("Não foi possível salvar. Tente novamente.");
    } finally {
      setSalvandoRegras(false);
    }
  }

  function editarForm(mudanca: Partial<FormularioRegras>) {
    setForm((atual) => (atual ? { ...atual, ...mudanca } : atual));
    setMensagemRegras("");
  }

  function renderParcela(contrato: ContratoComissao, linha: LinhaComissao, parcela: Parcela) {
    const estado = estadoDe(parcela);
    return (
      <View key={parcela.registroId ?? `mes${parcela.mes}`} style={styles.parcela}>
        <View style={styles.parcelaInfo}>
          <Text style={styles.parcelaTitulo}>
            {rotuloMes(parcela.mes)}  ·  {parcela.numero}/{contrato.totalMeses}  ·  {formatarMoeda(parcela.valor)}
          </Text>
          {parcela.proporcional ? (
            <Text style={styles.parcelaEstado}>
              Proporcional: {parcela.proporcional} ({formatarMoeda(parcela.base)})
            </Text>
          ) : null}
          <Text
            style={[
              styles.parcelaEstado,
              estado === "paga" && { color: colors.success },
              estado === "apagar" && { color: colors.primary },
            ]}
          >
            {parcela.pagamento
              ? `Paga em ${data(parcela.pagamento.em)}${parcela.pagamento.por ? ` por ${parcela.pagamento.por}` : ""}`
              : estado === "apagar"
                ? `A pagar desde ${data(vencimentoDaParcela(parcela.mes))}`
                : `Prevista para ${data(vencimentoDaParcela(parcela.mes))}`}
          </Text>
          {parcela.naoSeAplicaMais ? (
            <Text style={styles.aviso}>Não se aplica mais: a regra ou o contrato mudou depois do pagamento.</Text>
          ) : null}
          {parcela.valorMudouDepoisDePagar ? (
            <Text style={styles.aviso}>O valor do mês mudou depois do pagamento.</Text>
          ) : null}
        </View>
        {parcela.pagamento ? (
          <Pressable onPress={() => desfazer(contrato, linha, parcela)} hitSlop={6}>
            <Text style={styles.acaoExcluir}>Desfazer</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => pagar(contrato, linha, parcela)} hitSlop={6}>
            <Text style={styles.acaoEditar}>Pagar</Text>
          </Pressable>
        )}
      </View>
    );
  }

  function renderLinha(contrato: ContratoComissao, linha: LinhaComissao) {
    const id = idDaLinha(linha);
    const editando = editandoId === id;
    const aberta = abertas.includes(id);
    const doLinha = totaisDasParcelas(linha.parcelas);
    const pagas = linha.parcelas.filter((p) => p.pagamento).length;
    const proxima = linha.parcelas.find((p) => estadoDe(p) === "apagar");
    const porMes = comissaoPorMes(linha.parcelas.map((p) => ({ ...p, paga: Boolean(p.pagamento) })));
    const temEmAberto = linha.parcelas.some((p) => !p.pagamento);
    const visiveis = status === "todas" ? linha.parcelas : linha.parcelas.filter((p) => estadoDe(p) === status);
    return (
      <View key={linha.chave} style={styles.linha}>
        <View style={styles.linhaTopo}>
          <Text style={styles.linhaNome}>{linha.beneficiarioNome}</Text>
          <View style={[styles.selo, temEmAberto ? styles.seloAPagar : styles.seloPaga]}>
            <Text style={styles.seloTexto}>
              {pagas}/{linha.parcelas.length} {linha.parcelas.length === 1 ? "paga" : "pagas"}
            </Text>
          </View>
        </View>
        <Text style={styles.detalhe}>
          {ROTULO_PAPEL[linha.papel]}  ·  {formatarPercentual(porMes?.percentual ?? linha.percentual)}
          {linha.percentualProprio ? "  (ajustado)" : ""}
        </Text>
        <Text style={styles.comissao}>{formatarMoeda(porMes?.valor ?? 0)} por mês</Text>
        <Text style={styles.detalhe}>
          A pagar {formatarMoeda(doLinha.aPagar)}  ·  Previsto {formatarMoeda(doLinha.previsto)}  ·  Pago{" "}
          {formatarMoeda(doLinha.pago)}
        </Text>

        {editando ? (
          <View style={styles.edicao}>
            <TextInput
              style={styles.input}
              placeholder="Percentual desta comissão (%)"
              keyboardType="decimal-pad"
              value={percentualEdicao}
              onChangeText={setPercentualEdicao}
              autoFocus
            />
            <Text style={styles.dica}>Vale para os meses ainda não pagos deste contrato.</Text>
            {erroEdicao ? <Text style={styles.erro}>{erroEdicao}</Text> : null}
            <View style={styles.acoes}>
              <Pressable onPress={() => salvarPercentualDaLinha(linha)}>
                <Text style={styles.acaoSalvar}>Salvar</Text>
              </Pressable>
              {linha.percentualProprio ? (
                <Pressable onPress={() => usarPercentualDasRegras(linha.clienteId, linha.chave)}>
                  <Text style={styles.acaoEditar}>Usar o das regras</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => setEditandoId(null)}>
                <Text style={styles.acaoCancelar}>Cancelar</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.acoes}>
            {proxima ? (
              <Pressable style={styles.botaoPagar} onPress={() => pagar(contrato, linha, proxima)}>
                <Text style={styles.botaoPagarTexto}>Pagar {rotuloMes(proxima.mes)}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => alternarMeses(id)}>
              <Text style={styles.acaoEditar}>{aberta ? "Ocultar meses" : "Ver meses"}</Text>
            </Pressable>
            {contrato.situacao === "ativo" && temEmAberto ? (
              <Pressable onPress={() => iniciarEdicao(linha)}>
                <Text style={styles.acaoEditar}>Ajustar %</Text>
              </Pressable>
            ) : null}
          </View>
        )}
        {aberta ? visiveis.map((p) => renderParcela(contrato, linha, p)) : null}
      </View>
    );
  }

  function renderContrato({ item }: { item: { contrato: ContratoComissao; linhas: LinhaComissao[] } }) {
    const { contrato, linhas } = item;
    const aviso = ROTULO_SITUACAO[contrato.situacao];
    const ativo = contrato.situacao === "ativo";
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitulo}>{contrato.razaoSocial}</Text>
        <Text style={styles.detalhe}>
          {contrato.semVendedor
            ? `Sem vendedor (cadastrado por ${contrato.vendedorNome})`
            : `Vendedor: ${contrato.vendedorNome}`}
          {contrato.dataFechamento ? `  ·  Fechado em ${data(contrato.dataFechamento)}` : ""}
        </Text>
        {periodoDeServico(contrato) ? (
          <Text style={styles.detalhe}>Serviço: {periodoDeServico(contrato)}</Text>
        ) : null}
        {contrato.situacao !== "excluido" ? (
          <Text style={styles.detalhe}>
            {formatarMoeda(contrato.valorMensal)} por mês  ·  {contrato.totalMeses}{" "}
            {contrato.totalMeses === 1 ? "parcela" : "parcelas"}
          </Text>
        ) : null}
        {aviso ? <Text style={styles.aviso}>{aviso}</Text> : null}
        {ativo && !contrato.dataFechamento && !contrato.inicioServico ? (
          <Text style={styles.aviso}>Sem data de fechamento: os meses contam a partir do cadastro.</Text>
        ) : null}
        {ativo && contrato.semPrazo ? (
          <Text style={styles.aviso}>
            Há produto sem tempo de contrato (conta só 1 mês). Preencha os meses na ficha do cliente.
          </Text>
        ) : null}
        {ativo ? (
          <Pressable style={styles.agencia} onPress={() => alternarAgencia(contrato)}>
            <View style={[styles.caixa, contrato.veioPelaAgencia && styles.caixaMarcada]}>
              {contrato.veioPelaAgencia ? <Text style={styles.caixaVisto}>✓</Text> : null}
            </View>
            <Text style={styles.agenciaTexto}>Cliente veio pela {regras.agenciaNome || "agência"}</Text>
          </Pressable>
        ) : null}
        {contrato.zeradas.map((z) => (
          <View key={z.chave} style={styles.zerada}>
            <Text style={styles.zeradaTexto}>
              {z.beneficiarioNome} ({ROTULO_PAPEL[z.papel].toLowerCase()}) está com 0% neste contrato.
            </Text>
            <Pressable onPress={() => usarPercentualDasRegras(contrato.clienteId, z.chave)} hitSlop={6}>
              <Text style={styles.acaoEditar}>Restaurar</Text>
            </Pressable>
          </View>
        ))}
        {linhas.length === 0 ? (
          <Text style={styles.semLinhas}>
            Nenhuma comissão neste contrato. Defina percentuais na aba Regras.
          </Text>
        ) : (
          linhas.map((linha) => renderLinha(contrato, linha))
        )}
      </View>
    );
  }

  function renderResumo({ item }: { item: ResumoBeneficiario }) {
    return (
      <Pressable style={styles.card} onPress={() => abrirContratosDe(item.chave)}>
        <Text style={styles.cardTitulo}>{item.nome}</Text>
        <Text style={styles.detalhe}>
          {item.papeis.map((p) => ROTULO_PAPEL[p]).join("  ·  ")}
          {"  ·  "}
          {item.contratos} contrato{item.contratos === 1 ? "" : "s"}
        </Text>
        <View style={styles.resumoLinha}>
          <Valor rotulo="A pagar" valor={item.aPagar} cor={colors.primary} />
          <Valor rotulo="Previsto" valor={item.previsto} cor={colors.textMuted} />
          <Valor rotulo="Pago" valor={item.pago} cor={colors.success} />
        </View>
        <Text style={styles.verContratos}>Ver contratos ›</Text>
      </Pressable>
    );
  }

  function renderMes({ item }: { item: MesPrevisao }) {
    const estado = estadoDaParcela(false, item.mes);
    return (
      <View style={styles.card}>
        <View style={styles.linhaTopo}>
          <Text style={styles.linhaNome}>{rotuloMes(item.mes)}</Text>
          <Text style={styles.mesTotal}>{formatarMoeda(item.total)}</Text>
        </View>
        <Text style={styles.dica}>
          {item.aberto === 0
            ? "Tudo pago"
            : `${estado === "apagar" ? "A pagar" : "Previsto"} ${formatarMoeda(item.aberto)}${
                estado === "apagar" ? " desde " : " para "
              }${data(vencimentoDaParcela(item.mes))}${
                item.pago > 0 ? `  ·  pago ${formatarMoeda(item.pago)}` : ""
              }`}
        </Text>
        {item.beneficiarios.map((b) => (
          <View key={b.chave} style={styles.mesBeneficiario}>
            <Text style={styles.mesBeneficiarioNome}>{b.nome}</Text>
            <Text style={styles.mesBeneficiarioValor}>{formatarMoeda(b.total)}</Text>
          </View>
        ))}
      </View>
    );
  }

  const chipsBeneficiario = (
    <View>
      <Text style={styles.rotuloFiltro}>Quem recebe</Text>
      <View style={styles.chips}>
        <Chip texto="Todos" ativo={beneficiarioFiltro === null} onPress={() => setBeneficiarioFiltro(null)} />
        {resumo.map((r) => (
          <Chip
            key={r.chave}
            texto={r.nome}
            ativo={beneficiarioFiltro === r.chave}
            onPress={() => setBeneficiarioFiltro(beneficiarioFiltro === r.chave ? null : r.chave)}
          />
        ))}
      </View>
    </View>
  );

  const cabecalhoContratos = (
    <View>
      {chipsBeneficiario}
      <Text style={styles.rotuloFiltro}>Situação</Text>
      <View style={styles.chips}>
        <Chip texto="Todas" ativo={status === "todas"} onPress={() => setStatus("todas")} />
        <Chip texto="A pagar" ativo={status === "apagar"} onPress={() => setStatus("apagar")} />
        <Chip texto="Previstas" ativo={status === "prevista"} onPress={() => setStatus("prevista")} />
        <Chip texto="Pagas" ativo={status === "paga"} onPress={() => setStatus("paga")} />
      </View>
    </View>
  );

  const botaoExportar = (
    <Pressable
      style={[styles.botaoLargo, (exportando || todasLinhas.length === 0) && styles.botaoDesabilitado]}
      onPress={exportar}
      disabled={exportando || todasLinhas.length === 0}
    >
      {exportando ? (
        <ActivityIndicator color={colors.surface} />
      ) : (
        <Text style={styles.botaoPagarTexto}>Exportar planilha (Excel)</Text>
      )}
    </Pressable>
  );

  const cabecalhoPrevisao = (
    <View>
      <Text style={styles.ajuda}>
        Comissão mês a mês até o fim de cada contrato. Ainda falta pagar{" "}
        {formatarMoeda(totais.aPagar + totais.previsto)}
        {beneficiarioFiltro ? " para quem está selecionado" : ""}.
      </Text>
      {chipsBeneficiario}
      {botaoExportar}
    </View>
  );

  const vendedoresDisponiveis = vendedores.filter(
    (v) => v.ativo && !form?.fixos.some((f) => f.vendedorId === v.id)
  );

  const abaRegras = form ? (
    <ScrollView contentContainerStyle={styles.lista} keyboardShouldPersistTaps="handled">
      <Text style={styles.ajuda}>
        Percentuais aplicados sobre o valor mensal do contrato, em cada mês. Em cada contrato você ainda
        pode ajustar o percentual.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitulo}>Vendedor que fechou a venda</Text>
        <Text style={styles.detalhe}>
          Vale para todos os vendedores. Contratos marcados "sem vendedor" no cadastro não geram essa
          comissão.
        </Text>
        <CampoPercentual valor={form.vendedor} onChange={(v) => editarForm({ vendedor: v })} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitulo}>Recebem em todos os contratos</Text>
        <Text style={styles.detalhe}>Seja qual for o vendedor da venda.</Text>
        {form.fixos.length === 0 ? <Text style={styles.semLinhas}>Ninguém adicionado.</Text> : null}
        {form.fixos.map((f) => (
          <View key={f.vendedorId} style={styles.fixoLinha}>
            <Text style={styles.fixoNome}>{f.nome}</Text>
            <CampoPercentual
              valor={f.percentual}
              onChange={(v) =>
                editarForm({
                  fixos: form.fixos.map((x) => (x.vendedorId === f.vendedorId ? { ...x, percentual: v } : x)),
                })
              }
            />
            <Pressable
              onPress={() => editarForm({ fixos: form.fixos.filter((x) => x.vendedorId !== f.vendedorId) })}
            >
              <Text style={styles.acaoExcluir}>Remover</Text>
            </Pressable>
          </View>
        ))}
        {vendedoresDisponiveis.length > 0 ? (
          <View>
            <Text style={styles.rotuloFiltro}>Adicionar pessoa</Text>
            <View style={styles.chips}>
              {vendedoresDisponiveis.map((v) => (
                <Chip
                  key={v.id}
                  texto={`+ ${v.nome}`}
                  ativo={false}
                  onPress={() =>
                    editarForm({ fixos: [...form.fixos, { vendedorId: v.id, nome: v.nome, percentual: "" }] })
                  }
                />
              ))}
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitulo}>Estabelecimentos</Text>
        <Text style={styles.detalhe}>Sobre o valor dos produtos do contrato naquele estabelecimento.</Text>
        {estabelecimentos.length === 0 ? <Text style={styles.semLinhas}>Nenhum estabelecimento.</Text> : null}
        {estabelecimentos.map((e) => (
          <View key={e.id} style={styles.fixoLinha}>
            <Text style={styles.fixoNome}>{e.nome}</Text>
            <CampoPercentual
              valor={form.estabelecimentos[e.id] ?? ""}
              onChange={(v) => editarForm({ estabelecimentos: { ...form.estabelecimentos, [e.id]: v } })}
            />
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitulo}>Agência</Text>
        <Text style={styles.detalhe}>
          Recebe quando o contrato é marcado como "veio pela agência", sobre o valor mensal do contrato.
        </Text>
        <TextInput
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Nome da agência"
          value={form.agenciaNome}
          onChangeText={(v) => editarForm({ agenciaNome: v })}
        />
        <CampoPercentual valor={form.agencia} onChange={(v) => editarForm({ agencia: v })} />
      </View>

      {erroRegras ? <Text style={styles.erro}>{erroRegras}</Text> : null}
      {mensagemRegras ? <Text style={styles.sucesso}>{mensagemRegras}</Text> : null}
      <Pressable style={styles.botaoLargo} onPress={handleSalvarRegras} disabled={salvandoRegras}>
        {salvandoRegras ? (
          <ActivityIndicator color={colors.surface} />
        ) : (
          <Text style={styles.botaoPagarTexto}>Salvar regras</Text>
        )}
      </Pressable>
    </ScrollView>
  ) : (
    <ActivityIndicator style={{ marginTop: 30 }} color={colors.primary} />
  );

  const semContratos = (
    <Text style={styles.vazio}>
      Nenhuma comissão ainda. Quando um cliente for para "Contrato fechado", as comissões aparecem aqui
      (confira os percentuais na aba Regras).
    </Text>
  );

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.resumoTotais}>
        <Caixa rotulo="A pagar" valor={totais.aPagar} cor={colors.primary} />
        <Caixa rotulo="Previsto" valor={totais.previsto} cor={colors.textMuted} />
        <Caixa rotulo="Pago" valor={totais.pago} cor={colors.success} />
      </View>

      <View style={styles.abas}>
        {ABAS.map((a) => (
          <Pressable key={a.id} style={[styles.aba, aba === a.id && styles.abaAtiva]} onPress={() => setAba(a.id)}>
            <Text style={[styles.abaTexto, aba === a.id && styles.abaTextoAtivo]}>{a.label}</Text>
          </Pressable>
        ))}
      </View>

      {carregando ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={colors.primary} />
      ) : aba === "resumo" ? (
        <FlatList
          data={resumo}
          keyExtractor={(r) => r.chave}
          renderItem={renderResumo}
          contentContainerStyle={styles.lista}
          ListHeaderComponent={
            <View>
              <Text style={styles.ajuda}>
                O cliente paga cada mês no dia 5 do mês seguinte. "A pagar" são os meses que já passaram desse
                dia e não foram pagos; "Previsto", os que ainda vão chegar nele, até o fim dos contratos. Toque
                para ver os contratos.
              </Text>
              {botaoExportar}
            </View>
          }
          ListEmptyComponent={semContratos}
        />
      ) : aba === "contratos" ? (
        <FlatList
          data={contratosVisiveis}
          keyExtractor={(i) => i.contrato.clienteId}
          renderItem={renderContrato}
          contentContainerStyle={styles.lista}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={cabecalhoContratos}
          ListEmptyComponent={
            <Text style={styles.vazio}>
              {contratos.length === 0 ? "Nenhum contrato fechado ainda." : "Nenhum contrato nesse filtro."}
            </Text>
          }
        />
      ) : aba === "previsao" ? (
        <FlatList
          data={previsao}
          keyExtractor={(m) => String(m.mes)}
          renderItem={renderMes}
          contentContainerStyle={styles.lista}
          ListHeaderComponent={cabecalhoPrevisao}
          ListEmptyComponent={semContratos}
        />
      ) : (
        abaRegras
      )}
    </KeyboardAvoidingView>
  );
}

function Chip({ texto, ativo, onPress }: { texto: string; ativo: boolean; onPress: () => void }) {
  return (
    <Pressable style={[styles.chip, ativo && styles.chipAtivo]} onPress={onPress}>
      <Text style={[styles.chipTexto, ativo && styles.chipTextoAtivo]}>{texto}</Text>
    </Pressable>
  );
}

function Caixa({ rotulo, valor, cor }: { rotulo: string; valor: number; cor: string }) {
  return (
    <View style={styles.resumoCaixa}>
      <Text style={styles.resumoRotulo}>{rotulo}</Text>
      <Text style={[styles.resumoValor, { color: cor }]}>{formatarMoeda(valor)}</Text>
    </View>
  );
}

function Valor({ rotulo, valor, cor }: { rotulo: string; valor: number; cor: string }) {
  return (
    <View>
      <Text style={styles.resumoRotulo}>{rotulo}</Text>
      <Text style={[styles.resumoValor, { color: cor }]}>{formatarMoeda(valor)}</Text>
    </View>
  );
}

function CampoPercentual({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  return (
    <View style={styles.campoPercentual}>
      <TextInput
        style={[styles.input, styles.inputPercentual]}
        placeholder="0"
        keyboardType="decimal-pad"
        value={valor}
        onChangeText={onChange}
      />
      <Text style={styles.sinalPercentual}>%</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  resumoTotais: { flexDirection: "row", gap: 8, paddingHorizontal: 20, paddingTop: 16 },
  resumoCaixa: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 10,
  },
  resumoRotulo: { fontSize: 12, fontFamily: "Prompt_500Medium", color: colors.textMuted },
  resumoValor: { fontSize: 15, fontFamily: "Prompt_600SemiBold", marginTop: 2 },
  resumoLinha: { flexDirection: "row", flexWrap: "wrap", gap: 20, marginTop: 8 },
  verContratos: {
    alignSelf: "flex-end",
    fontSize: 12,
    fontFamily: "Prompt_600SemiBold",
    color: colors.accent,
    marginTop: 6,
  },
  abas: {
    flexDirection: "row",
    marginHorizontal: 20,
    marginTop: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  aba: { flex: 1, paddingVertical: 10, alignItems: "center" },
  abaAtiva: { backgroundColor: colors.primary },
  abaTexto: { fontSize: 13, fontFamily: "Prompt_500Medium", color: colors.textMuted },
  abaTextoAtivo: { color: colors.surface, fontFamily: "Prompt_600SemiBold" },
  lista: { padding: 20, paddingBottom: 40 },
  ajuda: {
    fontSize: 13,
    fontFamily: "Prompt_400Regular",
    color: colors.textMuted,
    marginBottom: 14,
    lineHeight: 18,
  },
  dica: { fontSize: 12, fontFamily: "Prompt_400Regular", color: colors.textMuted, marginTop: 2 },
  rotuloFiltro: {
    fontSize: 11,
    fontFamily: "Prompt_600SemiBold",
    color: colors.textMuted,
    marginBottom: 6,
    marginTop: 4,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
  },
  chipAtivo: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipTexto: { fontSize: 12, fontFamily: "Prompt_400Regular", color: colors.textMuted },
  chipTextoAtivo: { color: colors.surface, fontFamily: "Prompt_600SemiBold" },
  vazio: {
    color: colors.textMuted,
    fontFamily: "Prompt_400Regular",
    textAlign: "center",
    marginTop: 20,
    lineHeight: 20,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTitulo: { fontSize: 15, fontFamily: "Prompt_600SemiBold", color: colors.text, marginBottom: 2 },
  detalhe: { fontSize: 13, fontFamily: "Prompt_400Regular", color: colors.text, marginBottom: 2 },
  agencia: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10, paddingVertical: 4 },
  agenciaTexto: { flex: 1, fontSize: 13, fontFamily: "Prompt_500Medium", color: colors.text },
  caixa: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  caixaMarcada: { backgroundColor: colors.accent, borderColor: colors.accent },
  caixaVisto: { color: colors.surface, fontSize: 14, fontFamily: "Prompt_600SemiBold" },
  zerada: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 },
  zeradaTexto: { flex: 1, fontSize: 12, fontFamily: "Prompt_400Regular", color: colors.textMuted },
  semLinhas: {
    fontSize: 13,
    fontFamily: "Prompt_400Regular",
    color: colors.textMuted,
    marginTop: 10,
    lineHeight: 18,
  },
  linha: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  linhaTopo: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 2,
  },
  linhaNome: { flex: 1, fontSize: 14, fontFamily: "Prompt_600SemiBold", color: colors.text },
  selo: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  seloAPagar: { backgroundColor: colors.warning + "33" },
  seloPaga: { backgroundColor: colors.success + "33" },
  seloTexto: { fontSize: 12, fontFamily: "Prompt_600SemiBold", color: colors.primary },
  comissao: { fontSize: 15, fontFamily: "Prompt_600SemiBold", color: colors.primary, marginVertical: 2 },
  parcela: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
    paddingLeft: 10,
    borderLeftWidth: 3,
    borderLeftColor: colors.border,
  },
  parcelaInfo: { flex: 1, minWidth: 0 },
  parcelaTitulo: { fontSize: 13, fontFamily: "Prompt_500Medium", color: colors.text },
  parcelaEstado: { fontSize: 12, fontFamily: "Prompt_400Regular", color: colors.textMuted },
  mesTotal: { fontSize: 15, fontFamily: "Prompt_600SemiBold", color: colors.primary },
  mesBeneficiario: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  mesBeneficiarioNome: { flex: 1, fontSize: 13, fontFamily: "Prompt_400Regular", color: colors.text },
  mesBeneficiarioValor: { fontSize: 13, fontFamily: "Prompt_500Medium", color: colors.text },
  aviso: { fontSize: 12, fontFamily: "Prompt_600SemiBold", color: colors.danger, marginTop: 4 },
  edicao: { marginTop: 12, gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
    fontFamily: "Prompt_400Regular",
    color: colors.text,
  },
  campoPercentual: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  inputPercentual: { width: 90 },
  sinalPercentual: { fontSize: 15, fontFamily: "Prompt_500Medium", color: colors.textMuted },
  fixoLinha: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 2,
  },
  fixoNome: { fontSize: 14, fontFamily: "Prompt_500Medium", color: colors.text },
  erro: { color: colors.danger, fontFamily: "Prompt_400Regular", fontSize: 13, marginTop: 6 },
  sucesso: { color: colors.success, fontFamily: "Prompt_600SemiBold", fontSize: 13, marginTop: 6 },
  acoes: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 16, marginTop: 10 },
  botaoPagar: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  botaoPagarTexto: { color: colors.surface, fontFamily: "Prompt_600SemiBold", fontSize: 13 },
  botaoLargo: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    padding: 14,
    alignItems: "center",
    marginTop: 4,
    marginBottom: 14,
  },
  botaoDesabilitado: { opacity: 0.4 },
  acaoEditar: { color: colors.accent, fontFamily: "Prompt_600SemiBold", fontSize: 13 },
  acaoExcluir: { color: colors.danger, fontFamily: "Prompt_600SemiBold", fontSize: 13 },
  acaoSalvar: { color: colors.success, fontFamily: "Prompt_600SemiBold", fontSize: 13 },
  acaoCancelar: { color: colors.textMuted, fontFamily: "Prompt_400Regular", fontSize: 13 },
});
