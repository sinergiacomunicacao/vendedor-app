import * as XLSX from "xlsx";
import { Platform } from "react-native";

export type AbaPlanilha = {
  nome: string;
  colunas: string[];
  // Números vão como número (dá para somar no Excel) e saem com 2 casas.
  linhas: (string | number)[][];
};

// Exporta como .xlsx de verdade (não .csv) para nunca depender de como o
// Excel/Planilhas Google decide interpretar a codificação de um arquivo de
// texto — evita acentos/cedilha saindo corrompidos ao abrir o arquivo.
export async function exportarPastaDeTrabalho(nomeArquivo: string, abas: AbaPlanilha[], titulo: string) {
  const pasta = XLSX.utils.book_new();
  for (const aba of abas) {
    const planilha = XLSX.utils.aoa_to_sheet([aba.colunas, ...aba.linhas]);
    Object.keys(planilha).forEach((endereco) => {
      const celula = planilha[endereco];
      if (!endereco.startsWith("!") && celula.t === "n") celula.z = "#,##0.00";
    });
    planilha["!cols"] = aba.colunas.map((c) => ({ wch: Math.max(12, c.length + 2) }));
    XLSX.utils.book_append_sheet(pasta, planilha, aba.nome);
  }

  if (Platform.OS === "web") {
    XLSX.writeFile(pasta, nomeArquivo, { bookType: "xlsx" });
    return;
  }

  const bytes = XLSX.write(pasta, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const { File, Paths } = await import("expo-file-system");
  const Sharing = await import("expo-sharing");
  const file = new File(Paths.cache, nomeArquivo);
  file.create({ overwrite: true });
  file.write(new Uint8Array(bytes));
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      dialogTitle: titulo,
    });
  }
}

export async function exportarPlanilha(nomeArquivo: string, colunas: string[], linhas: string[][]) {
  await exportarPastaDeTrabalho(nomeArquivo, [{ nome: "Clientes", colunas, linhas }], "Exportar clientes");
}
