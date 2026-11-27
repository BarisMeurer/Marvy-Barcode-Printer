import { useMemo, useState } from "react";
import { useLoaderData } from "react-router";
import bwipjs from "bwip-js";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  const query = `#graphql
    query Variants($cursor: String) {
      productVariants(first: 250, after: $cursor) {
        nodes { id title sku barcode price product { title } }
        pageInfo { hasNextPage endCursor }
      }
    }`;

  const variants = [];
  let cursor = null;
  let hasNext = true;

  while (hasNext) {
    const response = await admin.graphql(query, { variables: { cursor } });
    const json = await response.json();
    if (!json.data) throw new Error(JSON.stringify(json.errors));
    const pv = json.data.productVariants;
    for (const n of pv.nodes) {
      variants.push({
        id: n.id,
        title: n.title,
        sku: n.sku,
        barcode: n.barcode,
        price: n.price,
        product: n.product.title,
      });
    }
    hasNext = pv.pageInfo.hasNextPage;
    cursor = pv.pageInfo.endCursor;
  }

  return { variants };
};

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function barcodeFor(v) {
  const code = v.barcode || v.sku;
  if (!code) return null;
  let bcid = "code128";
  if (/^\d{13}$/.test(code)) bcid = "ean13";
  else if (/^\d{12}$/.test(code)) bcid = "upca";
  return { code, bcid };
}

function makeSvg(bcid, text) {
  return bwipjs.toSVG({
    bcid,
    text,
    scale: 2,
    height: 10,
    includetext: true,
    textxalign: "center",
  });
}

const css = `
  .bl { font-family: system-ui, sans-serif; padding: 16px; color: #222; }
  .bl h1 { font-size: 20px; margin: 0 0 8px; }
  .bl .bar { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; margin: 12px 0; }
  .bl .bar label { font-size: 14px; }
  .bl input[type=number] { width: 70px; }
  .bl input[type=search] { padding: 6px 10px; width: 280px; }
  .bl button { padding: 8px 14px; font-size: 14px; cursor: pointer; }
  .bl table { border-collapse: collapse; width: 100%; font-size: 14px; }
  .bl th, .bl td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #ddd; }
  .bl th { position: sticky; top: 0; background: #f6f6f6; }
  .bl .status { color: #666; font-size: 14px; }
  .bl .warn { color: #b00; font-size: 14px; }
  .bl .tablewrap { max-height: 60vh; overflow: auto; }
  .label {
    box-sizing: border-box; padding: 1mm; overflow: hidden;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    font-size: 7pt; line-height: 1.15; text-align: center;
    break-after: page; page-break-after: always;
    border: 1px dashed #bbb; margin-bottom: 8px; background: #fff;
  }
  .label .t { font-weight: 600; max-height: 2.4em; overflow: hidden; }
  .label .bc { flex: 1; min-height: 0; width: 100%; display: flex; align-items: center; justify-content: center; }
  .label .bc svg { max-width: 100%; max-height: 100%; }
  .label .m { font-size: 7pt; }
  @media print {
    .no-print { display: none !important; }
    body { margin: 0 !important; }
    .bl { padding: 0 !important; }
    .label { border: none; margin: 0; }
  }
`;

export default function BarcodeLabels() {
  const { variants } = useLoaderData();

  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState({});
  const [qty, setQty] = useState({});
  const [width, setWidth] = useState(50);
  const [height, setHeight] = useState(25);
  const [showTitle, setShowTitle] = useState(true);
  const [showSku, setShowSku] = useState(false);
  const [showPrice, setShowPrice] = useState(true);
  const [labelsHtml, setLabelsHtml] = useState("");
  const [warn, setWarn] = useState("");

  const shown = useMemo(() => {
    const q = search.toLowerCase().trim();
    return variants.filter((v) =>
      `${v.product} ${v.title} ${v.sku || ""} ${v.barcode || ""}`.toLowerCase().includes(q),
    );
  }, [variants, search]);

  const toggle = (id, on) =>
    setSelected((s) => {
      const next = { ...s };
      if (on) next[id] = true;
      else delete next[id];
      return next;
    });

  const toggleAll = (on) =>
    setSelected((s) => {
      const next = { ...s };
      for (const v of shown) {
        if (on) next[v.id] = true;
        else delete next[v.id];
      }
      return next;
    });

  function buildLabels() {
    const w = parseFloat(width) || 50;
    const h = parseFloat(height) || 25;
    const skipped = [];
    let html = "";

    for (const v of variants) {
      if (!selected[v.id]) continue;
      const count = Math.max(1, parseInt(qty[v.id]) || 1);
      const bc = barcodeFor(v);
      const name = v.product + (v.title === "Default Title" ? "" : " " + v.title);
      if (!bc) {
        skipped.push(`${name} (no barcode or SKU)`);
        continue;
      }

      let svg;
      try {
        svg = makeSvg(bc.bcid, bc.code);
      } catch (e) {
        try {
          svg = makeSvg("code128", bc.code);
        } catch (e2) {
          skipped.push(`${name} (could not make barcode)`);
          continue;
        }
      }

      const meta = [];
      if (showSku && v.sku) meta.push(esc(v.sku));
      if (showPrice) meta.push("\u20ac" + esc(v.price));

      const label = `<div class="label" style="width:${w}mm;height:${h}mm">
        ${showTitle ? `<div class="t">${esc(name)}</div>` : ""}
        <div class="bc">${svg}</div>
        ${meta.length ? `<div class="m">${meta.join(" | ")}</div>` : ""}
      </div>`;
      html += label.repeat(count);
    }

    setLabelsHtml(html);
    setWarn(skipped.length ? "Skipped: " + skipped.join(", ") : "");
    if (!html) setWarn("Tick at least one product first. " + (skipped.length ? "Skipped: " + skipped.join(", ") : ""));
    return html !== "";
  }

  const onPrint = () => {
    if (buildLabels()) setTimeout(() => window.print(), 300);
  };

  return (
    <div className="bl">
      <style>{css}</style>
      <style>{`@page { size: ${parseFloat(width) || 50}mm ${parseFloat(height) || 25}mm; margin: 0; }`}</style>

      <div className="no-print">
        <h1>Barcode labels</h1>
        <div className="status">
          {variants.length} variants loaded, {shown.length} shown
        </div>

        <div className="bar">
          <input
            type="search"
            placeholder="Search product, SKU or barcode"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label>
            <input type="checkbox" onChange={(e) => toggleAll(e.target.checked)} /> Select all shown
          </label>
        </div>

        <div className="bar">
          <label>
            Label width (mm){" "}
            <input type="number" value={width} onChange={(e) => setWidth(e.target.value)} />
          </label>
          <label>
            Label height (mm){" "}
            <input type="number" value={height} onChange={(e) => setHeight(e.target.value)} />
          </label>
          <label>
            <input type="checkbox" checked={showTitle} onChange={(e) => setShowTitle(e.target.checked)} /> Product name
          </label>
          <label>
            <input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} /> SKU
          </label>
          <label>
            <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Price (&euro;)
          </label>
          <button onClick={buildLabels}>Preview labels</button>
          <button onClick={onPrint}>Print</button>
        </div>
        <div className="warn">{warn}</div>

        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Qty</th>
                <th>Product</th>
                <th>Variant</th>
                <th>SKU</th>
                <th>Barcode</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((v) => (
                <tr key={v.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={!!selected[v.id]}
                      onChange={(e) => toggle(v.id, e.target.checked)}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="1"
                      value={qty[v.id] ?? 1}
                      onChange={(e) => setQty((q) => ({ ...q, [v.id]: e.target.value }))}
                    />
                  </td>
                  <td>{v.product}</td>
                  <td>{v.title === "Default Title" ? "" : v.title}</td>
                  <td>{v.sku}</td>
                  <td>{v.barcode}</td>
                  <td>{v.price}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 style={{ marginTop: 28 }}>Preview</h2>
      </div>

      <div id="print-area" dangerouslySetInnerHTML={{ __html: labelsHtml }} />
    </div>
  );
}