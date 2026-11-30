import * as XLSX from "xlsx";
import { Image, Platform } from "react-native";
import { AbaSinergia, gerarXlsxSinergia } from "./xlsxSinergia";

const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Baixa o arquivo no navegador; no app nativo, abre o compartilhamento.
async function salvarArquivo(nomeArquivo: string, bytes: Uint8Array, titulo: string) {
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: TIPO_XLSX }));
    const link = document.createElement("a");
    link.href = url;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return;
  }

  const { File, Paths } = await import("expo-file-system");
  const Sharing = await import("expo-sharing");
  const file = new File(Paths.cache, nomeArquivo);
  file.create({ overwrite: true });
  file.write(bytes);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: TIPO_XLSX, dialogTitle: titulo });
  }
}

// Logo para o cabeçalho das planilhas. Se não carregar, a planilha sai sem ele.
async function carregarLogo(): Promise<Uint8Array | undefined> {
  try {
    const modulo = require("../../assets/logo-full.png");
    const uri: string | undefined =
      typeof modulo === "string" ? modulo : modulo?.uri ?? Image.resolveAssetSource?.(modulo)?.uri;
    if (!uri) return undefined;
    const resposta = await fetch(uri);
    if (!resposta.ok) return undefined;
    const bytes = new Uint8Array(await resposta.arrayBuffer());
    // Assinatura de um PNG: evita embutir uma página de erro como imagem.
    return bytes[0] === 0x89 && bytes[1] === 0x50 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

// Planilha com a identidade visual da Sinergia (logo, cores e tabelas).
export async function exportarPlanilhaSinergia(nomeArquivo: string, abas: AbaSinergia[], titulo: string) {
  await salvarArquivo(nomeArquivo, gerarXlsxSinergia(abas, await carregarLogo()), titulo);
}

// Exporta como .xlsx de verdade (não .csv) para nunca depender de como o
// Excel/Planilhas Google decide interpretar a codificação de um arquivo de
// texto — evita acentos/cedilha saindo corrompidos ao abrir o arquivo.
export async function exportarPlanilha(nomeArquivo: string, colunas: string[], linhas: string[][]) {
  const planilha = XLSX.utils.aoa_to_sheet([colunas, ...linhas]);
  const pasta = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta, planilha, "Clientes");

  if (Platform.OS === "web") {
    XLSX.writeFile(pasta, nomeArquivo, { bookType: "xlsx" });
    return;
  }
  const bytes = XLSX.write(pasta, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  await salvarArquivo(nomeArquivo, new Uint8Array(bytes), "Exportar clientes");
}
