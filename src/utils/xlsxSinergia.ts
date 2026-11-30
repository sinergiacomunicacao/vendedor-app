// Gera um .xlsx com a identidade visual da Sinergia: logo, título, destaques e
// uma tabela de verdade do Excel (filtro, linhas alternadas e total) por aba.
// A biblioteca `xlsx` usada no relatório de clientes não grava estilos, então
// aqui os arquivos XML do formato são montados direto, sem dependências.

export type ColunaPlanilha = {
  titulo: string;
  // "data": o valor é o horário em milissegundos (Date.getTime()).
  tipo?: "texto" | "moeda" | "percentual" | "inteiro" | "data";
  // Soma na linha de total.
  total?: boolean;
  // Texto longo: quebra dentro da célula (a linha fica mais alta).
  quebra?: boolean;
};

export type Destaque = {
  rotulo: string;
  valor: number;
  cor?: "primaria" | "neutra" | "verde";
  // Contagem (sem R$).
  inteiro?: boolean;
};

export type AbaSinergia = {
  // Nome da aba e da tabela (sem espaços no nome da tabela, gerado daqui).
  nome: string;
  titulo: string;
  subtitulo?: string;
  destaques?: Destaque[];
  colunas: ColunaPlanilha[];
  // "" = célula vazia.
  linhas: (string | number)[][];
};

// Cores do tema (src/theme/colors.ts), no formato ARGB do Excel.
const COR = {
  primaria: "FF374F5F",
  amarelo: "FFFEBE4C",
  amareloClaro: "FFFDF0D5",
  fundo: "FFF5F6FA",
  borda: "FFDDE2E6",
  texto: "FF1F2E38",
  neutra: "FF5A6B76",
  verde: "FF4E8A2B",
  branco: "FFFFFFFF",
};

// Índices em cellXfs (ver estilos()).
const ESTILO = {
  titulo: 1,
  subtitulo: 2,
  faixa: 3,
  rotuloDestaque: 4,
  destaquePrimaria: 5,
  destaqueNeutra: 6,
  destaqueVerde: 7,
  cabecalho: 8,
  texto: 9,
  moeda: 10,
  percentual: 11,
  inteiro: 12,
  cabecalhoDireita: 13,
  cabecalhoCentro: 14,
  destaqueInteiro: 15,
  data: 16,
  textoQuebra: 17,
};

const LINHA_ROTULOS = 6;
const LINHA_VALORES = 7;
const LINHA_CABECALHO = 9;
// Logo em pixels (proporção do assets/logo-full.png, 1200x714).
const LOGO = { largura: 126, altura: 75 };
const EMU_POR_PIXEL = 9525;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_PLANILHA = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACOTE = "http://schemas.openxmlformats.org/package/2006/relationships";

function escapar(texto: string) {
  return texto
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function letraDaColuna(indice: number) {
  let n = indice + 1;
  let letras = "";
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

function celulaTexto(ref: string, texto: string, estilo: number) {
  return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escapar(texto)}</t></is></c>`;
}

function celulaNumero(ref: string, valor: number, estilo: number, formula?: string) {
  const f = formula ? `<f>${escapar(formula)}</f>` : "";
  return `<c r="${ref}" s="${estilo}">${f}<v>${valor}</v></c>`;
}

function linhaXml(numero: number, celulas: string, altura?: number) {
  const h = altura ? ` ht="${altura}" customHeight="1"` : "";
  return `<row r="${numero}"${h}>${celulas}</row>`;
}

function estiloDaColuna(coluna: ColunaPlanilha) {
  return coluna.quebra ? ESTILO.textoQuebra : ESTILO[coluna.tipo ?? "texto"];
}

// Número de série do Excel para a data local de um horário em milissegundos.
function serialDeData(ms: number) {
  const d = new Date(ms);
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
}

// O Excel não ajusta sozinho a altura de linhas geradas assim: estima quantas
// linhas de texto a célula mais longa vai ocupar.
function alturaDaLinha(aba: AbaSinergia, valores: (string | number)[], larguras: number[]) {
  let linhasDeTexto = 1;
  aba.colunas.forEach((coluna, i) => {
    if (!coluna.quebra) return;
    // Com folga: a quebra é por palavra e a fonte não tem largura fixa.
    const cabem = Math.max(1, larguras[i] - 6);
    const ocupa = String(valores[i] ?? "")
      .split("\n")
      .reduce((t, trecho) => t + Math.max(1, Math.ceil(trecho.length / cabem)), 0);
    linhasDeTexto = Math.max(linhasDeTexto, ocupa);
  });
  return Math.min(180, Math.max(18, linhasDeTexto * 15 + 6));
}

// O título acompanha o alinhamento dos dados da coluna.
function estiloDoCabecalho(coluna: ColunaPlanilha) {
  if (coluna.tipo === "moeda") return ESTILO.cabecalhoDireita;
  if (coluna.tipo === "percentual" || coluna.tipo === "inteiro" || coluna.tipo === "data") {
    return ESTILO.cabecalhoCentro;
  }
  return ESTILO.cabecalho;
}

function larguraDaColuna(aba: AbaSinergia, indice: number) {
  const coluna = aba.colunas[indice];
  const maiorDado = Math.max(
    0,
    ...aba.linhas.map((l) => {
      const v = l[indice];
      if (typeof v === "number") return coluna.tipo === "moeda" ? 13 : coluna.tipo === "data" ? 10 : 7;
      return Math.max(...String(v ?? "").split("\n").map((trecho) => trecho.length));
    })
  );
  // O título pode quebrar em duas linhas, então não precisa caber inteiro. As
  // primeiras colunas também mostram os destaques (valores em fonte maior).
  const minima = indice < (aba.destaques?.length ?? 0) ? 18 : coluna.tipo === "moeda" ? 15 : 9;
  // +5: folga do recuo das células de texto.
  const largura = Math.max(maiorDado + 5, Math.min(coluna.titulo.length + 5, 20), minima);
  // A primeira coluna abriga o logo.
  return Math.min(indice === 0 ? Math.max(largura, 26) : largura, coluna.quebra ? 46 : 50);
}

function nomeDaTabela(nome: string) {
  const limpo = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ""));
  return `Tab${limpo}`;
}

// Nomes de coluna dentro de referências como Tabela[coluna].
function referenciaDeColuna(titulo: string) {
  return titulo.replace(/['[\]#]/g, "'$&");
}

function planilhaXml(aba: AbaSinergia, temLogo: boolean) {
  const colunas = aba.colunas;
  const ultima = letraDaColuna(colunas.length - 1);
  const linhas = aba.linhas.length > 0 ? aba.linhas : [["Nenhum registro", ...colunas.slice(1).map(() => "")]];
  const linhaTotal = LINHA_CABECALHO + linhas.length + 1;
  const xml: string[] = [];

  xml.push(linhaXml(1, celulaTexto("B1", aba.titulo, ESTILO.titulo), 30));
  xml.push(linhaXml(2, aba.subtitulo ? celulaTexto("B2", aba.subtitulo, ESTILO.subtitulo) : "", 18));
  xml.push(linhaXml(3, "", 12));
  xml.push(
    linhaXml(4, colunas.map((_, i) => `<c r="${letraDaColuna(i)}4" s="${ESTILO.faixa}"/>`).join(""), 4)
  );
  xml.push(linhaXml(5, "", 8));
  const destaques = (aba.destaques ?? []).slice(0, colunas.length);
  xml.push(
    linhaXml(
      LINHA_ROTULOS,
      destaques
        .map((d, i) => celulaTexto(`${letraDaColuna(i)}${LINHA_ROTULOS}`, d.rotulo.toUpperCase(), ESTILO.rotuloDestaque))
        .join(""),
      destaques.length ? 17 : 4
    )
  );
  const estiloDestaque = {
    primaria: ESTILO.destaquePrimaria,
    neutra: ESTILO.destaqueNeutra,
    verde: ESTILO.destaqueVerde,
  };
  xml.push(
    linhaXml(
      LINHA_VALORES,
      destaques
        .map((d, i) =>
          celulaNumero(
            `${letraDaColuna(i)}${LINHA_VALORES}`,
            d.valor,
            d.inteiro ? ESTILO.destaqueInteiro : estiloDestaque[d.cor ?? "primaria"]
          )
        )
        .join(""),
      destaques.length ? 24 : 4
    )
  );
  xml.push(linhaXml(8, "", 10));
  xml.push(
    linhaXml(
      LINHA_CABECALHO,
      colunas
        .map((c, i) => celulaTexto(`${letraDaColuna(i)}${LINHA_CABECALHO}`, c.titulo, estiloDoCabecalho(c)))
        .join(""),
      32
    )
  );
  const larguras = colunas.map((_, i) => larguraDaColuna(aba, i));
  linhas.forEach((valores, l) => {
    const numero = LINHA_CABECALHO + 1 + l;
    const celulas = colunas
      .map((coluna, i) => {
        const ref = `${letraDaColuna(i)}${numero}`;
        const valor = valores[i];
        if (typeof valor === "number") {
          const numeroDaCelula = coluna.tipo === "data" ? serialDeData(valor) : valor;
          return celulaNumero(ref, numeroDaCelula, estiloDaColuna(coluna));
        }
        return valor ? celulaTexto(ref, valor, estiloDaColuna(coluna)) : `<c r="${ref}" s="${estiloDaColuna(coluna)}"/>`;
      })
      .join("");
    xml.push(linhaXml(numero, celulas, alturaDaLinha(aba, valores, larguras)));
  });
  const tabela = nomeDaTabela(aba.nome);
  xml.push(
    linhaXml(
      linhaTotal,
      colunas
        .map((coluna, i) => {
          const ref = `${letraDaColuna(i)}${linhaTotal}`;
          if (i === 0) return celulaTexto(ref, "TOTAL", ESTILO.texto);
          if (!coluna.total) return `<c r="${ref}" s="${estiloDaColuna(coluna)}"/>`;
          const soma = linhas.reduce((t, v) => t + (typeof v[i] === "number" ? (v[i] as number) : 0), 0);
          // SUBTOTAL acompanha o filtro da tabela.
          return celulaNumero(
            ref,
            Math.round(soma * 100) / 100,
            estiloDaColuna(coluna),
            `SUBTOTAL(109,${tabela}[${referenciaDeColuna(coluna.titulo)}])`
          );
        })
        .join(""),
      20
    )
  );

  const cols = larguras
    .map((largura, i) => `<col min="${i + 1}" max="${i + 1}" width="${largura}" customWidth="1"/>`)
    .join("");
  const desenho = temLogo ? '<drawing r:id="rId2"/>' : "";

  const folha =
    `${XML}<worksheet xmlns="${NS_PLANILHA}" xmlns:r="${NS_REL}">` +
    `<sheetPr><tabColor rgb="${COR.primaria}"/><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${ultima}${linhaTotal}"/>` +
    '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${cols}</cols><sheetData>${xml.join("")}</sheetData>` +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    `${desenho}<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`;

  const tabelaXml = (id: number) =>
    `${XML}<table xmlns="${NS_PLANILHA}" id="${id}" name="${tabela}" displayName="${tabela}" ` +
    `ref="A${LINHA_CABECALHO}:${ultima}${linhaTotal}" totalsRowCount="1">` +
    `<autoFilter ref="A${LINHA_CABECALHO}:${ultima}${linhaTotal - 1}"/>` +
    `<tableColumns count="${colunas.length}">` +
    colunas
      .map((c, i) => {
        const total = i === 0 ? ' totalsRowLabel="TOTAL"' : c.total ? ' totalsRowFunction="sum"' : "";
        return `<tableColumn id="${i + 1}" name="${escapar(c.titulo)}"${total}/>`;
      })
      .join("") +
    "</tableColumns>" +
    '<tableStyleInfo name="Sinergia" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>' +
    "</table>";

  return { folha, tabelaXml };
}

function estilos() {
  const fonte = (tamanho: number, cor: string, negrito = false) =>
    `<font>${negrito ? "<b/>" : ""}<sz val="${tamanho}"/><color rgb="${cor}"/><name val="Calibri"/><family val="2"/></font>`;
  const fundoSolido = (cor: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="${cor}"/><bgColor indexed="64"/></patternFill></fill>`;
  const xf = (fontId: number, extra: { numFmt?: number; fill?: number; border?: number; alinhamento?: string } = {}) =>
    `<xf numFmtId="${extra.numFmt ?? 0}" fontId="${fontId}" fillId="${extra.fill ?? 0}" borderId="${extra.border ?? 0}" xfId="0"` +
    `${extra.numFmt ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}` +
    `${extra.fill ? ' applyFill="1"' : ""}${extra.border ? ' applyBorder="1"' : ""} applyAlignment="1">` +
    `<alignment ${extra.alinhamento ?? 'vertical="center"'}/></xf>`;
  const destaque = (fontId: number) =>
    xf(fontId, { numFmt: 164, fill: 3, border: 1, alinhamento: 'horizontal="left" vertical="center"' });
  const alinhado = (horizontal: "left" | "right" | "center", quebra = false) =>
    `horizontal="${horizontal}" vertical="center"${horizontal === "center" ? "" : ' indent="1"'}${quebra ? ' wrapText="1"' : ""}`;
  const lado = (nome: string, cor: string, estilo = "thin") =>
    `<${nome} style="${estilo}"><color rgb="${cor}"/></${nome}>`;

  return (
    `${XML}<styleSheet xmlns="${NS_PLANILHA}">` +
    '<numFmts count="3">' +
    '<numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;\\-&quot;R$&quot;\\ #,##0.00;&quot;-&quot;"/>' +
    '<numFmt numFmtId="165" formatCode="General&quot;%&quot;"/>' +
    '<numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts>' +
    '<fonts count="7">' +
    fonte(11, COR.texto) +
    fonte(18, COR.primaria, true) +
    fonte(10, COR.neutra) +
    fonte(9, COR.neutra, true) +
    fonte(14, COR.primaria, true) +
    fonte(14, COR.neutra, true) +
    fonte(14, COR.verde, true) +
    "</fonts>" +
    '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    fundoSolido(COR.amarelo) +
    fundoSolido(COR.fundo) +
    "</fills>" +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
    `<border><left/><right/><top/>${lado("bottom", COR.amarelo, "medium")}<diagonal/></border></borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="18">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    xf(1, { alinhamento: 'vertical="bottom"' }) +
    xf(2, { alinhamento: 'vertical="top"' }) +
    xf(0, { fill: 2 }) +
    xf(3, { fill: 3, alinhamento: 'horizontal="left" vertical="bottom"' }) +
    destaque(4) +
    destaque(5) +
    destaque(6) +
    xf(0, { alinhamento: alinhado("left", true) }) +
    xf(0, { alinhamento: alinhado("left") }) +
    xf(0, { numFmt: 164, alinhamento: alinhado("right") }) +
    xf(0, { numFmt: 165, alinhamento: alinhado("center") }) +
    xf(0, { numFmt: 1, alinhamento: alinhado("center") }) +
    xf(0, { alinhamento: alinhado("right", true) }) +
    xf(0, { alinhamento: alinhado("center", true) }) +
    xf(4, { numFmt: 1, fill: 3, border: 1, alinhamento: 'horizontal="left" vertical="center"' }) +
    xf(0, { numFmt: 166, alinhamento: alinhado("center") }) +
    xf(0, { alinhamento: alinhado("left", true) }) +
    "</cellXfs>" +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    // Estilo de tabela "Sinergia": as cores acompanham filtro e ordenação.
    '<dxfs count="4">' +
    `<dxf><border>${lado("left", COR.borda)}${lado("right", COR.borda)}${lado("top", COR.borda)}${lado("bottom", COR.borda)}${lado("horizontal", COR.borda)}</border></dxf>` +
    `<dxf><font><b/><color rgb="${COR.branco}"/></font><fill><patternFill patternType="solid"><bgColor rgb="${COR.primaria}"/></patternFill></fill></dxf>` +
    `<dxf><font><b/><color rgb="${COR.primaria}"/></font><fill><patternFill patternType="solid"><bgColor rgb="${COR.amareloClaro}"/></patternFill></fill><border>${lado("top", COR.amarelo, "medium")}</border></dxf>` +
    `<dxf><fill><patternFill patternType="solid"><bgColor rgb="${COR.fundo}"/></patternFill></fill></dxf>` +
    "</dxfs>" +
    '<tableStyles count="1" defaultTableStyle="Sinergia" defaultPivotStyle="PivotStyleLight16">' +
    '<tableStyle name="Sinergia" pivot="0" count="4">' +
    '<tableStyleElement type="wholeTable" dxfId="0"/><tableStyleElement type="headerRow" dxfId="1"/>' +
    '<tableStyleElement type="totalRow" dxfId="2"/><tableStyleElement type="firstRowStripe" dxfId="3"/>' +
    "</tableStyle></tableStyles></styleSheet>"
  );
}

function desenhoXml() {
  const cx = LOGO.largura * EMU_POR_PIXEL;
  const cy = LOGO.altura * EMU_POR_PIXEL;
  return (
    `${XML}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_REL}">` +
    "<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>47625</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>" +
    `<xdr:ext cx="${cx}" cy="${cy}"/>` +
    '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Sinergia Comunicação"/>' +
    '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>' +
    '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
    `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>'
  );
}

function relacoes(itens: [tipo: string, alvo: string][]) {
  return (
    `${XML}<Relationships xmlns="${NS_PACOTE}">` +
    itens.map(([tipo, alvo], i) => `<Relationship Id="rId${i + 1}" Type="${NS_REL}/${tipo}" Target="${alvo}"/>`).join("") +
    "</Relationships>"
  );
}

// ---------- ZIP (sem compressão) ----------

const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(dados: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i++) c = TABELA_CRC[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(arquivos: { nome: string; dados: Uint8Array }[]) {
  const codificador = new TextEncoder();
  const partes: Uint8Array[] = [];
  const indice: Uint8Array[] = [];
  let posicao = 0;
  // Data fixa (1º/1/2026) no formato do ZIP.
  const DATA = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const arquivo of arquivos) {
    const nome = codificador.encode(arquivo.nome);
    const crc = crc32(arquivo.dados);
    const tamanho = arquivo.dados.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nomes em UTF-8
    local.setUint16(12, DATA, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, tamanho, true);
    local.setUint32(22, tamanho, true);
    local.setUint16(26, nome.length, true);
    partes.push(new Uint8Array(local.buffer), nome, arquivo.dados);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(14, DATA, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, tamanho, true);
    central.setUint32(24, tamanho, true);
    central.setUint16(28, nome.length, true);
    central.setUint32(42, posicao, true);
    indice.push(new Uint8Array(central.buffer), nome);

    posicao += 30 + nome.length + tamanho;
  }

  const tamanhoIndice = indice.reduce((t, p) => t + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, arquivos.length, true);
  fim.setUint16(10, arquivos.length, true);
  fim.setUint32(12, tamanhoIndice, true);
  fim.setUint32(16, posicao, true);

  const todas = [...partes, ...indice, new Uint8Array(fim.buffer)];
  const saida = new Uint8Array(todas.reduce((t, p) => t + p.length, 0));
  let deslocamento = 0;
  for (const parte of todas) {
    saida.set(parte, deslocamento);
    deslocamento += parte.length;
  }
  return saida;
}

// ---------- pacote ----------

export function gerarXlsxSinergia(abas: AbaSinergia[], logoPng?: Uint8Array): Uint8Array {
  const codificador = new TextEncoder();
  const arquivos: { nome: string; dados: Uint8Array }[] = [];
  const adicionar = (nome: string, texto: string) => arquivos.push({ nome, dados: codificador.encode(texto) });
  const tipos: string[] = [];
  const registrar = (parte: string, tipo: string) =>
    tipos.push(`<Override PartName="/${parte}" ContentType="application/vnd.openxmlformats-officedocument.${tipo}+xml"/>`);

  abas.forEach((aba, i) => {
    const n = i + 1;
    const { folha, tabelaXml } = planilhaXml(aba, Boolean(logoPng));
    adicionar(`xl/worksheets/sheet${n}.xml`, folha);
    registrar(`xl/worksheets/sheet${n}.xml`, "spreadsheetml.worksheet");
    adicionar(`xl/tables/table${n}.xml`, tabelaXml(n));
    registrar(`xl/tables/table${n}.xml`, "spreadsheetml.table");

    const relacoesDaAba: [string, string][] = [["table", `../tables/table${n}.xml`]];
    if (logoPng) {
      relacoesDaAba.push(["drawing", `../drawings/drawing${n}.xml`]);
      adicionar(`xl/drawings/drawing${n}.xml`, desenhoXml());
      registrar(`xl/drawings/drawing${n}.xml`, "drawing");
      adicionar(`xl/drawings/_rels/drawing${n}.xml.rels`, relacoes([["image", "../media/logo.png"]]));
    }
    adicionar(`xl/worksheets/_rels/sheet${n}.xml.rels`, relacoes(relacoesDaAba));
  });
  if (logoPng) arquivos.push({ nome: "xl/media/logo.png", dados: logoPng });

  adicionar(
    "xl/workbook.xml",
    `${XML}<workbook xmlns="${NS_PLANILHA}" xmlns:r="${NS_REL}"><bookViews><workbookView/></bookViews><sheets>` +
      abas.map((a, i) => `<sheet name="${escapar(a.nome.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
      "</sheets></workbook>"
  );
  registrar("xl/workbook.xml", "spreadsheetml.sheet.main");
  adicionar(
    "xl/_rels/workbook.xml.rels",
    relacoes([
      ...abas.map((_, i): [string, string] => ["worksheet", `worksheets/sheet${i + 1}.xml`]),
      ["styles", "styles.xml"],
    ])
  );
  adicionar("xl/styles.xml", estilos());
  registrar("xl/styles.xml", "spreadsheetml.styles");
  adicionar("_rels/.rels", relacoes([["officeDocument", "xl/workbook.xml"]]));
  adicionar(
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      `${tipos.join("")}</Types>`
  );

  return zip(arquivos);
}
