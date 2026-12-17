"use strict";

const $ = selector => document.querySelector(selector);
const $$ = selector => document.querySelectorAll(selector);
const icon = id => '<svg aria-hidden="true" class="icon"><use href="#' + id + '"/></svg>';
const escapeText = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const number = value => value.toLocaleString("id-ID");
const normalize = value => value.toLocaleLowerCase("id").normalize("NFKD").replace(/\p{M}/gu,"")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Apply local edits and deletion markers without modifying the imported source.
const records = new Map(catalog.map(row => [row.id,row]));
for (const row of additions) {
  if (row.deleted) records.delete(row.id);
  else {
    const original = records.get(row.id);
    if (row.category === "Lainnya" && original?.category) row.category = original.category;
    records.set(row.id,row);
  }
}
catalog.length = 0;
for (const row of records.values()) {
  if (row.storePrice && !row.storeUrl) {
    row.storeUrl = row.url;
    row.url = row.academic.url;
  }
  if (row.groupedWith && !records.has(row.groupedWith)) delete row.groupedWith;
  if (row.variants) row.variants = row.variants.filter(id => records.has(id));
  catalog.push(row);
}
const byId = new Map(catalog.map(item => [item.id, item]));
const storageKey = "usk-press.saved.v1";
const featured = ["40217","40302","40806","42313","15637","ak-feae2077df4e","xl-c2e02e32f3968d","ak-bb75da86c7d3","31063","ak-11f413b48ae4","29941","ak-0812d747d780","40297","40281","40094","42390"];
const topics = ["Pendidikan","Bisnis & Ekonomi","Kesehatan & Kedokteran","Teknologi & Teknik","Sains & Matematika","Pertanian & Peternakan","Bahasa & Sastra"];
const mainBooks = catalog.filter(item => item.kind === "Buku" && !item.groupedWith);
const pageSize = 20;
const scopeTitles = {books:"Koleksi Buku", all:"Katalog Lengkap", saved:"Tersimpan"};
let scope = "books";
let page = 1;
let pool = [];
let saved = new Set();
let noticeTimer;
try {
  saved = new Set(JSON.parse(localStorage.getItem(storageKey) || "[]").filter(id => byId.has(id)));
} catch {}

function priceGroup(item) {
  if (!item.min) return "Harga tidak tersedia";
  if (+item.min < 50000) return "Di bawah Rp50.000";
  if (+item.min <= 100000) return "Rp50.000 – Rp100.000";
  return "Di atas Rp100.000";
}
for (const item of catalog) {
  item.search = normalize([item.title,item.author,item.editor,item.isbn,item.eisbn,item.publisher,
    item.year,item.topic,item.subject,item.category,item.tags,item.id,item.alias,item.academic?.topics].join(" "));
  item.codes = [item.isbn,item.eisbn].map(v => (v || "").replace(/\D/g,""));
  item.collections = [];
  if (item.academic) item.collections.push("Katalog akademik");
  item.yearLabel = item.year || "Tanpa tahun";
  item.priceGroup = priceGroup(item);
  item.featured = featured.includes(item.id) ? featured.indexOf(item.id) : featured.length;
}

const facets = [
  {key:"kind",title:"Jenis entri"},
  {key:"collections",title:"Koleksi"},
  {key:"category",title:"Kategori",limit:7},
  {key:"yearLabel",title:"Tahun terbit",limit:5},
  {key:"priceGroup",title:"Harga mulai",collapsed:true}
];
const selected = Object.fromEntries(facets.map(f => [f.key, new Set()]));
function facetValues(item,key) {
  return Array.isArray(item[key]) ? item[key] : [item[key]];
}
function buildFilters() {
  $("#facets").replaceChildren();
  for (const facet of facets) {
    const counts = new Map();
    for (const item of pool) {
      for (const value of facetValues(item,facet.key)) counts.set(value,(counts.get(value) || 0) + 1);
    }
    if (!counts.size || (counts.size === 1 && counts.values().next().value === pool.length)) continue;
    const labels = [...counts.keys()];
    if (facet.key === "collections") labels.sort();
    if (facet.key === "category") {
      const rank = text => topics.includes(text) ? topics.indexOf(text) : topics.length;
      labels.sort((a,b) => rank(a) - rank(b) || a.localeCompare(b,"id"));
    }
    if (facet.key === "yearLabel") labels.sort((a,b) => (+b || 0) - (+a || 0));
    const section = document.createElement("details");
    section.open = !facet.collapsed;
    section.innerHTML = '<summary>' + facet.title + icon("down") + '</summary><div class="options"></div>';
    const choices = section.querySelector(".options");
    labels.forEach((value, index) => {
      const row = document.createElement("label");
      row.hidden = index >= facet.limit;
      row.innerHTML = '<input type="checkbox"><span>' + escapeText(value) + '</span><small>' + counts.get(value) + '</small>';
      const box = row.querySelector("input");
      box.checked = selected[facet.key].has(value);
      box.onchange = () => {
        if (box.checked) selected[facet.key].add(value);
        else selected[facet.key].delete(value);
        refresh();
      };
      row.dataset.facet = facet.key;
      row.dataset.value = value;
      choices.append(row);
    });
    if (labels.length > facet.limit) {
      const more = document.createElement("button");
      more.className = "link more";
      function expand(open) {
        [...choices.children].forEach((row,i) => row.hidden = !open && i >= facet.limit);
        more.setAttribute("aria-expanded",open);
        more.innerHTML = (open ? "Tampilkan lebih sedikit" : "Lihat semua") + icon("down");
      }
      expand(false);
      more.onclick = () => expand(more.getAttribute("aria-expanded") !== "true");
      section.append(more);
    }
    $("#facets").append(section);
  }
}

function showScope(next) {
  stats.hidden = true;
  statsTab.setAttribute("aria-pressed","false");
  $(".hero").hidden = false;
  $("#catalog").hidden = false;
  scope = next;
  if (scope === "all") pool = catalog;
  else if (scope === "saved") pool = catalog.filter(item => saved.has(item.id));
  else pool = mainBooks;
  $$("[data-scope]").forEach(btn => btn.setAttribute("aria-pressed", btn.dataset.scope === scope));
  $("#heading").textContent = scopeTitles[scope];
  $(".hero h1").textContent = {books:"Jelajahi Koleksi Buku",all:"Katalog Lengkap",saved:"Koleksi Tersimpan"}[scope];
  $(".hero p").textContent = {
    books:"Temukan buku terbitan Universitas Syiah Kuala Press.",
    all:"Telusuri seluruh entri USK Press, termasuk majalah dan produk cetak.",
    saved:"Temukan kembali koleksi yang Anda simpan di peramban ini."
  }[scope];
  $("#query").value = "";
  $("#order").value = "featured";
  clearFilters();
  buildFilters();
}

function clearFilters() {
  Object.values(selected).forEach(set => set.clear());
  $$(".options input").forEach(box => box.checked = false);
  refresh();
}
function activeFilters() {
  $("#active").replaceChildren();
  const rows = [...$$(".options label")];
  for (const [key,values] of Object.entries(selected)) {
    for (const value of values) {
      const button = document.createElement("button");
      button.innerHTML = escapeText(value) + icon("close");
      button.setAttribute("aria-label","Hapus filter " + value);
      button.onclick = () => {
        selected[key].delete(value);
        const row = rows.find(el => el.dataset.facet === key && el.dataset.value === value);
        if (row) row.querySelector("input").checked = false;
        refresh();
      };
      $("#active").append(button);
    }
  }
}
function ordered(a,b,key,direction) {
  if (!a[key] || !b[key]) return Number(!a[key]) - Number(!b[key]);
  return direction * (+a[key] - +b[key]);
}
const sorts = {
  featured:(a,b) => a.featured - b.featured || ordered(a,b,"year",-1) || a.title.localeCompare(b.title,"id"),
  new:(a,b) => ordered(a,b,"year",-1) || (b.date || "").localeCompare(a.date || ""),
  old:(a,b) => ordered(a,b,"year",1) || (a.date || "z").localeCompare(b.date || "z"),
  az:(a,b) => a.title.localeCompare(b.title,"id"),
  za:(a,b) => b.title.localeCompare(a.title,"id"),
  low:(a,b) => ordered(a,b,"min",1),
  high:(a,b) => ordered(a,b,"min",-1)
};
function results() {
  const query = normalize($("#query").value);
  const digits = /^[\d ]+$/.test(query) ? query.replaceAll(" ","") : "";
  const terms = query.split(" ");
  const matchesText = item => {
    if (terms.length === 1) return item.search.includes(query);
    const words = item.search.split(" ");
    return terms.every(term => words.some(word => word.startsWith(term)));
  };
  const filters = Object.entries(selected).filter(([,set]) => set.size);
  return pool.filter(item => {
    if (!filters.every(([key,values]) => facetValues(item,key).some(value => values.has(value)))) return false;
    return (digits && item.codes.some(code => code.includes(digits))) || matchesText(item);
  }).sort(sorts[$("#order").value]);
}
const tints = ["#e5f1e6","#f7eddd","#e6eff6","#f3eae8","#eeeafa","#e5f2ef","#f6efdc","#eaece2"];
const cloth = ["#336854","#89583c","#2c5270","#813e47","#584573","#29685b","#966537","#5a6444"];
function stage(item,index) {
  const color = index % tints.length;
  const type = item.kind === "Buku" ? "USK PRESS" : item.kind;
  const fallback = '<div class="cover placeholder" style="aspect-ratio:.69"><span>' + escapeText(item.title) +
    '</span><small>' + escapeText(type) + '</small></div>';
  let content = fallback;
  if (item.image && !item.frame) {
    content = '<img class="cover uploaded" alt="" src="' + escapeText(item.image) + '" loading="lazy">';
  } else if (item.image) {
    // The store often places the book within a larger promotional poster.
    const [x,y,w,h,ratio=.69] = item.frame;
    const frame = ratio >= 1 ? 'width:76%;height:auto;' : '';
    const position = 'width:' + 10000/w + '%;height:' + 10000/h + '%;left:' + -100*x/w + '%;top:' + -100*y/h + '%';
    content = '<div class="cover" style="' + frame + 'aspect-ratio:' + ratio + '"><img alt="" src="' + escapeText(item.image) +
      '" style="' + position + '" loading="lazy"></div>';
  }
  return '<div class="stage" style="--tint:' + tints[color] + ';--cloth:' + cloth[color] + '">' + content + '</div>';
}
function meta(item) {
  return '<div class="meta"><span>' + escapeText(item.category) + '</span>' +
    (item.year ? '<time>' + item.year + '</time>' : '') + '</div>';
}
function bookmark(item,detail=false) {
  const on = saved.has(item.id);
  const action = on ? "Hapus dari tersimpan" : "Simpan";
  return '<button class="' + (detail ? "save-detail" : "bookmark") + '" data-save="' + item.id +
    '" aria-label="' + action + ' ' + escapeText(item.title) + '" aria-pressed="' + on + '">' +
    icon("mark") + (detail ? (on ? "Tersimpan" : "Simpan") : "") + '</button>';
}
function price(item) {
  if (!item.min) return "";
  const rupiah = n => "Rp" + number(+n);
  return rupiah(item.min) + (item.min !== item.max ? " – " + rupiah(item.max) : "");
}
function author(item) {
  if (item.author && item.author !== item.title) return item.author;
  return item.publisher || price(item);
}
function card(item,index) {
  return '<div class="card">' + stage(item,index) + '<div class="info">' + meta(item) +
    '<h3><button class="title" data-open="' + item.id + '"><span class="clamp">' + escapeText(item.title) +
    '</span></button></h3><p class="author">' + escapeText(author(item)) + '</p><p class="clamp excerpt">' +
    escapeText(item.summary || item.tags) + '</p></div>' + bookmark(item) + '</div>';
}
function pagination(total) {
  const bar = $("#pages");
  bar.replaceChildren();
  if (total <= 1) return;
  function add(target,content,label) {
    const btn = document.createElement("button");
    btn.innerHTML = content;
    btn.ariaLabel = label;
    btn.disabled = target < 1 || target > total;
    if (target === page) btn.setAttribute("aria-current","page");
    btn.onclick = () => { page = target; render(); $("#catalog").scrollIntoView(); };
    bar.append(btn);
    return btn;
  }
  add(page-1,icon("back"),"Halaman sebelumnya");
  let last = 0;
  for (let n=1;n<=total;n++) {
    if (n !== 1 && n !== total && Math.abs(n-page)>1) continue;
    if (n > last+1) bar.append("…");
    add(n,n,"Halaman " + n);
    last = n;
  }
  add(page+1,icon("back"),"Halaman berikutnya").className = "next";
}
function refresh() { page = 1; render(); }
function render() {
  const items = results();
  const total = Math.ceil(items.length / pageSize);
  page = Math.max(1,Math.min(page,total));
  const start = (page-1)*pageSize;
  $("#saved-count").textContent = saved.size;
  const count = number(items.length) + (scope === "books" ? " buku" : " entri");
  $("#count").textContent = count;
  $("#export-pdf").disabled = !items.length;
  $("#export-pdf").title = "Unduh semua hasil sesuai filter (" + count + ")";
  $("#apply").textContent = "Lihat " + count;
  activeFilters();
  $("#cards").innerHTML = items.slice(start,start+pageSize).map(card).join("");
  pagination(total);
  const noSaved = scope === "saved" && !saved.size;
  $("#empty").hidden = !!items.length;
  $("#empty h3").textContent = noSaved ? "Belum ada yang tersimpan" : "Tidak ada hasil";
  $("#empty p").textContent = noSaved ? "Pilih ikon penanda pada buku yang ingin Anda simpan." : "Coba kata kunci lain atau kurangi filter.";
  $("#empty button").textContent = noSaved ? "Jelajahi buku" : "Hapus pencarian dan filter";
  $("#empty button").onclick = () => showScope(noSaved ? "books" : scope);
}

const detail = $("#detail");
function sourceLink(url,label) {
  return '<a href="' + escapeText(url) + '" target="_blank" rel="noopener noreferrer">' +
    escapeText(label) + icon("external") + '</a>';
}
function relatedSources(item) {
  const links = [];
  const academic = item.academic;
  if (academic && (item.storeUrl || (!item.added && item.url !== academic.url))) {
    const store = item.storePrice;
    const amount = store ? price({min:store[0],max:store[1]}) : price({min:academic.low,max:academic.high});
    const link = store ? sourceLink(item.storeUrl,"Commersyiana") : sourceLink(academic.url,"Katalog akademik");
    const facts = [amount];
    if (!store && item.year !== academic.year) facts.push(academic.year);
    if (!store && item.pages !== academic.pages) facts.push(academic.pages + " halaman");
    links.push(link + '<span>' + escapeText(facts.join(" · ")) + '</span>');
  }
  if (item.url && item.bookLink && item.url !== item.bookLink) {
    links.push(sourceLink(item.bookLink,item.bookStore));
  }
  for (const id of item.variants || []) {
    const other = byId.get(id);
    if (!other.url) continue;
    const label = other.tags?.includes("E-Book") ? "E-book" : "Produk " + id;
    links.push(sourceLink(other.url,label) + '<span>' + price(other) + '</span>');
  }
  if (!links.length) return "";
  return '<div class="sources">' + links.map(link => '<div>' + link + '</div>').join("") + '</div>';
}
function openItem(item) {
  const academic = item.academic;
  const mainUrl = item.url || item.bookLink;
  const academicLink = item.added && item.url === academic?.url;
  const productLink = mainUrl ? '<a class="primary" target="_blank" rel="noopener noreferrer" href="' +
    escapeText(mainUrl) + '">' + (academicLink ? "Katalog akademik" : item.url ? "Lihat di USK Press" : item.bookStore) +
    icon("external") + '</a>' : "";
  const fields = {
    "Penerbit":item.publisher, "Terbit":item.date ? new Date(item.date+"T12:00:00").toLocaleDateString("id-ID",{day:"numeric",month:"long",year:"numeric"}) : item.year,
    "Jumlah halaman":item.pages, "ISBN":item.isbn, "E-ISBN":item.eisbn, "Editor":item.editor,
    "Bahasa":item.language || academic?.language, "Edisi":item.edition, "Subkategori":item.subject, "Sampul":academic?.format, "Dimensi":academic?.size,
    "Kategori sumber":item.added ? academic.topics : item.topic || item.tags,
    "ID produk":/^\d+$/.test(item.id) ? item.id : "",
  };
  const info = Object.entries(fields).filter(([,value]) => value).map(([key,value]) =>
    '<div><dt>' + key + '</dt><dd>' + escapeText(value) + '</dd></div>').join("");
  const authorName = item.author === item.title ? "" : item.author;
  $("article").innerHTML = '<div class="overview">' + stage(item,0) + '<div>' + meta(item) +
    '<h2 id="item-title">' + escapeText(item.title) + '</h2><p class="by">' + escapeText(authorName) +
    '</p><p class="price">' + price(item) + '</p><div class="actions">' + productLink + bookmark(item,true) +
    '</div></div></div>' + relatedSources(item) + '<dl>' + info + '</dl>' +
    (item.summary ? '<h3>Sinopsis</h3><p class="synopsis">' + escapeText(item.summary) + '</p>' : '');
  detail.dataset.id = item.id;
  detail.showModal();
  detail.scrollTop = 0;
}
function toggleSave(id) {
  if (saved.has(id)) saved.delete(id);
  else saved.add(id);
  let message = saved.has(id) ? "Ditambahkan ke Tersimpan" : "Dihapus dari Tersimpan";
  try {
    localStorage.setItem(storageKey, JSON.stringify([...saved]));
  } catch { message = "Perubahan hanya berlaku selama halaman ini terbuka."; }
  $("#saved-count").textContent = saved.size;
  $$('[data-save="' + id + '"]').forEach(btn => {
    const focused = document.activeElement === btn;
    const inDetail = btn.classList.contains("save-detail");
    btn.outerHTML = bookmark(byId.get(id),inDetail);
    if (focused) $(inDetail ? ".save-detail" : '.bookmark[data-save="' + id + '"]').focus({preventScroll:true});
  });
  if (scope === "saved") {
    pool = catalog.filter(item => saved.has(item.id));
    buildFilters();
    render();
  }
  if (!detail.open) {
    $("#notice").textContent = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => $("#notice").textContent = "",1800);
  }
}
document.addEventListener("click",event => {
  const btn = event.target.closest("button");
  if (!btn) return;
  const {scope:target,view,save,open} = btn.dataset;
  if (target) showScope(target);
  if (view) {
    $("#cards").classList.toggle("list",view === "list");
    $$("[data-view]").forEach(button => button.setAttribute("aria-pressed",button === btn));
  }
  if (save) toggleSave(save);
  if (open) openItem(byId.get(open));
});
$(".reset").onclick = clearFilters;
$("#query").oninput = refresh;
$("#order").onchange = refresh;
$(".hero form").onsubmit = event => {
  event.preventDefault();
  refresh();
  $("#query").blur();
  $("#catalog").scrollIntoView();
};
const drawer = $("#drawer");
$("#filter-button").onclick = () => {
  drawer.append($("#panel"));
  drawer.showModal();
};
drawer.onclose = () => $("#desktop").append($("#panel"));
$("#dismiss").onclick = $("#apply").onclick = () => drawer.close();
matchMedia("(min-width:961px)").onchange = event => {
  if (event.matches && drawer.open) drawer.close();
};
for (const modal of [drawer,detail]) {
  modal.onclick = event => {
    if (event.target !== modal) return;
    const bounds = modal.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) modal.close();
  };
}
const stats = $("#statistics");
const statsTab = $("#statistics-tab");


function tally(items, field) {
  const counts = new Map();
  for (const item of items) {
    const value = item[field];
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts].sort((a,b) => b[1] - a[1]);
}

function chartButton(field, label, count) {
  const button = document.createElement("button");
  button.dataset.field = field;
  button.dataset.value = label;
  const unit = field === "kind" ? "entri" : "buku";
  button.setAttribute("aria-label", label + ", " + number(count) + " " + unit + ". Lihat daftar");
  button.onclick = () => {
    showScope(field === "kind" ? "all" : "books");
    if (field) {
      selected[field].add(label);
      buildFilters();
      refresh();
    }
    $("#heading").focus({preventScroll:true});
    $("#catalog").scrollIntoView();
  };
  return button;
}

function drawBreakdown() {
  const palette = {
    "Buku":"#23694e","Belum terverifikasi":"#9bcab2","Majalah":"#dfad51",
    "Percetakan":"#6687a3","Entri uji":"#a56c72"
  };
  const stops = [];
  let offset = 0;
  for (const [kind,count] of tally(catalog,"kind")) {
    const color = palette[kind] || "#a794ba";
    const start = 100 * offset / catalog.length;
    offset += count;
    stops.push(color + " " + start + "% " + 100 * offset / catalog.length + "%");
    const button = chartButton("kind",kind,count);
    button.style.setProperty("--swatch",color);
    button.innerHTML = "<span>" + escapeText(kind) + "</span><b>" + number(count) + "</b>";
    $("#legend").append(button);
  }
  $("#donut").style.background = "conic-gradient(" + stops.join(",") + ")";
  $("#total-items").textContent = number(catalog.length);
  const variants = catalog.filter(item => item.kind === "Buku" && item.groupedWith).length;
  $("#variant-note").textContent = number(variants) + " entri buku adalah varian produk yang digabung di koleksi utama.";
}

function drawDistributions() {
  const years = tally(mainBooks,"yearLabel");
  const maximum = Math.max(...years.map(([,count]) => count));
  years.sort(([a],[b]) => (+a || Infinity) - (+b || Infinity));
  for (const [year,count] of years) {
    const button = chartButton("yearLabel",year,count);
    if (year === "Tanpa tahun") {
      button.textContent = number(count) + " buku tanpa tahun terbit";
      $("#undated").append(button);
      continue;
    }
    button.style.setProperty("--fraction",count / maximum);
    button.innerHTML = "<b>" + number(count) + "</b><i></i><span>" + escapeText(year) + "</span>";
    if (count === maximum) button.className = "peak";
    $("#year-chart").append(button);
  }
  const categories = tally(mainBooks,"category");
  for (const [category,count] of categories) {
    const button = chartButton("category",category,count);
    button.style.setProperty("--share",100 * count / categories[0][1] + "%");
    button.innerHTML = "<span>" + escapeText(category) + "</span><i></i><b>" + number(count) + "</b>";
    $("#category-chart").append(button);
  }
  $("#category-count").textContent = number(categories.length) + " kategori";
  $("#collection-total").textContent = number(mainBooks.length) + " buku";
}

function showStats() {
  $(".hero").hidden = true;
  $("#catalog").hidden = true;
  stats.hidden = false;
  $$("[data-scope]").forEach(btn => btn.setAttribute("aria-pressed","false"));
  statsTab.setAttribute("aria-pressed","true");
  window.scrollTo(0,0);
}
statsTab.onclick = showStats;
drawBreakdown();
drawDistributions();


showScope("books");
if (location.hash === "#statistik") showStats();
