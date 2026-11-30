import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../contexts/AuthContext";
import { ouvirMinhasComissoes, PapelComissao, ProjecaoComId } from "../services/comissoes";
import { colors } from "../theme/colors";
import {
  comissaoPorMes,
  estadoDaParcela,
  EstadoParcela,
  rotuloMes,
  somarPorEstado,
  vencimentoDaParcela,
} from "../utils/comissoes";
import { formatarMoeda, formatarPercentual } from "../utils/format";

type FiltroStatus = "todas" | EstadoParcela;

const ROTULO_MEU_PAPEL: Record<PapelComissao, string> = {
  vendedor: "Você fechou esta venda",
  fixo: "Comissão em todos os contratos",
  estabelecimento: "Estabelecimento",
  agencia: "Agência",
};

const ROTULO_ESTADO: Record<EstadoParcela, string> = {
  paga: "Recebida",
  apagar: "A receber",
  prevista: "Prevista",
};

const AVISO_SITUACAO = {
  ativo: "",
  cancelado: "Contrato cancelado",
  reaberto: "Saiu de \"Contrato fechado\"",
  excluido: "Ficha excluída",
} as const;

function data(ms: number) {
  return new Date(ms).toLocaleDateString("pt-BR");
}

export default function MinhasComissoesScreen() {
  const { user } = useAuth();
  const [linhas, setLinhas] = useState<ProjecaoComId[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [status, setStatus] = useState<FiltroStatus>("todas");
  const [abertas, setAbertas] = useState<string[]>([]);

  useEffect(() => {
    if (!user) return;
    return ouvirMinhasComissoes(user.uid, (lista) => {
      // Linhas gravadas antes da comissão mensal não têm parcelas; somem até o
      // app de um gestor atualizá-las.
      setLinhas(lista.filter((l) => Array.isArray(l.parcelas)));
      setCarregando(false);
    });
  }, [user]);

  // Contratos fechados mais recentemente primeiro.
  const ordenadas = useMemo(
    () => [...linhas].sort((a, b) => (b.parcelas[0]?.mes ?? 0) - (a.parcelas[0]?.mes ?? 0)),
    [linhas]
  );

  const visiveis = ordenadas.filter(
    (l) => status === "todas" || l.parcelas.some((p) => estadoDaParcela(p.paga, p.mes) === status)
  );
  const totais = somarPorEstado(linhas.flatMap((l) => l.parcelas));
  const atualizadoEm = linhas.reduce((max, l) => Math.max(max, l.atualizadoEm ?? 0), 0);

  function alternarMeses(id: string) {
    setAbertas((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));
  }

  function renderLinha({ item }: { item: ProjecaoComId }) {
    const aviso = AVISO_SITUACAO[item.situacao];
    const doContrato = somarPorEstado(item.parcelas);
    const pagas = item.parcelas.filter((p) => p.paga).length;
    const porMes = comissaoPorMes(item.parcelas);
    const aberta = abertas.includes(item.id);
    const meses =
      status === "todas"
        ? item.parcelas
        : item.parcelas.filter((p) => estadoDaParcela(p.paga, p.mes) === status);
    return (
      <View style={styles.card}>
        <View style={styles.cardTopo}>
          <Text style={styles.cardTitulo}>{item.razaoSocial}</Text>
          <View style={[styles.selo, pagas < item.parcelas.length ? styles.seloAPagar : styles.seloPaga]}>
            <Text style={styles.seloTexto}>
              {pagas}/{item.parcelas.length} {item.parcelas.length === 1 ? "recebida" : "recebidas"}
            </Text>
          </View>
        </View>
        <Text style={styles.detalhe}>{ROTULO_MEU_PAPEL[item.papel]}</Text>
        {item.papel !== "vendedor" ? (
          <Text style={styles.detalhe}>
            {item.vendedorNome ? `Vendedor: ${item.vendedorNome}` : "Contrato sem vendedor"}
          </Text>
        ) : null}
        {item.periodoServico ? <Text style={styles.detalhe}>Serviço: {item.periodoServico}</Text> : null}
        <Text style={styles.detalhe}>
          {item.dataFechamento ? `Fechado em ${data(item.dataFechamento)}  ·  ` : ""}
          {item.totalParcelas} {item.totalParcelas === 1 ? "parcela" : "parcelas"}
        </Text>
        {porMes ? (
          <>
            <Text style={styles.detalhe}>
              {formatarPercentual(porMes.percentual)} de {formatarMoeda(porMes.base)}
            </Text>
            <Text style={styles.comissao}>{formatarMoeda(porMes.valor)} por mês</Text>
          </>
        ) : null}
        <Text style={styles.detalhe}>
          A receber {formatarMoeda(doContrato.aPagar)}  ·  Previsto {formatarMoeda(doContrato.previsto)}  ·  Recebido{" "}
          {formatarMoeda(doContrato.pago)}
        </Text>
        {aviso ? <Text style={styles.aviso}>{aviso}</Text> : null}
        <Pressable onPress={() => alternarMeses(item.id)} hitSlop={6}>
          <Text style={styles.verMeses}>{aberta ? "Ocultar meses" : "Ver meses"}</Text>
        </Pressable>
        {aberta
          ? meses.map((p) => (
              <View key={`${p.mes}-${p.numero}`} style={styles.parcela}>
                <Text style={styles.parcelaTitulo}>
                  {rotuloMes(p.mes)}  ·  {p.numero}/{item.totalParcelas}  ·  {formatarMoeda(p.valor)}
                </Text>
                {p.proporcional ? (
                  <Text style={styles.parcelaEstado}>
                    Proporcional: {p.proporcional} ({formatarMoeda(p.base)})
                  </Text>
                ) : null}
                <Text style={styles.parcelaEstado}>
                  {p.paga && p.pagaEm
                    ? `Recebida em ${data(p.pagaEm)}`
                    : `${ROTULO_ESTADO[estadoDaParcela(p.paga, p.mes)]} ${
                        estadoDaParcela(p.paga, p.mes) === "apagar" ? "desde" : "para"
                      } ${data(vencimentoDaParcela(p.mes))}`}
                </Text>
              </View>
            ))
          : null}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.resumo}>
        <Caixa rotulo="A receber" valor={totais.aPagar} cor={colors.primary} />
        <Caixa rotulo="Previsto" valor={totais.previsto} cor={colors.textMuted} />
        <Caixa rotulo="Recebido" valor={totais.pago} cor={colors.success} />
      </View>

      {carregando ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={colors.primary} />
      ) : (
        <FlatList
          data={visiveis}
          keyExtractor={(l) => l.id}
          renderItem={renderLinha}
          contentContainerStyle={styles.lista}
          ListHeaderComponent={
            <View style={styles.chips}>
              <Chip texto="Todas" ativo={status === "todas"} onPress={() => setStatus("todas")} />
              <Chip texto="A receber" ativo={status === "apagar"} onPress={() => setStatus("apagar")} />
              <Chip texto="Previstas" ativo={status === "prevista"} onPress={() => setStatus("prevista")} />
              <Chip texto="Recebidas" ativo={status === "paga"} onPress={() => setStatus("paga")} />
            </View>
          }
          ListFooterComponent={
            atualizadoEm > 0 ? (
              <Text style={styles.rodape}>
                Valores atualizados em {data(atualizadoEm)},{" "}
                {new Date(atualizadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.
              </Text>
            ) : null
          }
          ListEmptyComponent={
            <Text style={styles.vazio}>
              {linhas.length === 0
                ? "Você ainda não tem comissões. Quando um contrato seu for fechado, a comissão aparece aqui."
                : "Nenhuma comissão nesse filtro."}
            </Text>
          }
        />
      )}
    </View>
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  resumo: { flexDirection: "row", gap: 8, paddingHorizontal: 20, paddingTop: 16 },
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
  lista: { padding: 20, paddingBottom: 40 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 14 },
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
  rodape: {
    fontSize: 12,
    fontFamily: "Prompt_400Regular",
    color: colors.textMuted,
    textAlign: "center",
    marginTop: 8,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTopo: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 4,
  },
  cardTitulo: { flex: 1, fontSize: 15, fontFamily: "Prompt_600SemiBold", color: colors.text },
  selo: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  seloAPagar: { backgroundColor: colors.warning + "33" },
  seloPaga: { backgroundColor: colors.success + "33" },
  seloTexto: { fontSize: 12, fontFamily: "Prompt_600SemiBold", color: colors.primary },
  detalhe: { fontSize: 13, fontFamily: "Prompt_400Regular", color: colors.text, marginBottom: 2 },
  comissao: { fontSize: 16, fontFamily: "Prompt_600SemiBold", color: colors.primary, marginVertical: 2 },
  verMeses: { fontSize: 13, fontFamily: "Prompt_600SemiBold", color: colors.accent, marginTop: 8 },
  parcela: { marginTop: 10, paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: colors.border },
  parcelaTitulo: { fontSize: 13, fontFamily: "Prompt_500Medium", color: colors.text },
  parcelaEstado: { fontSize: 12, fontFamily: "Prompt_400Regular", color: colors.textMuted },
  aviso: { fontSize: 12, fontFamily: "Prompt_600SemiBold", color: colors.danger, marginTop: 4 },
});
