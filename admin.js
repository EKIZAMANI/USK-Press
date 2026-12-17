"use strict";

const adminDialog = $("#admin-dialog");
const signIn = $("#sign-in");
const bookForm = $("#new-book");
const message = $("#admin-message");
const cloud = location.protocol === "https:";
const hosted = cloud || location.protocol === "http:" && location.hostname === "127.0.0.1";
let editing = null;
let removeCover = false;
const categories = [...new Set([...mainBooks,...additions].filter(row=>row.kind==="Buku").map(book => book.category))].sort((a,b) => a.localeCompare(b,"id"));
if (cloud) $("#cover-help").textContent = "JPG, PNG, atau WebP hingga 3 MB.";
for (const category of categories) {
  bookForm.elements.category.add(new Option(category,category));
}

function setAdmin(active) {
  $("#manage").hidden = !active;
  $("#add").innerHTML = active ? "+ Tambah buku" : "Kelola buku";
  $("#add").setAttribute("aria-label",active ? "Tambah buku" : "Kelola buku");
  $("#choose-item").hidden = !!editing;
  signIn.hidden = active;
  bookForm.hidden = !active;
  $("#logout").hidden = !active;
  $("#admin-title").textContent = active ? (editing ? "Edit data" : "Tambah buku") : "Masuk sebagai pengelola";
  message.textContent = "";
}

async function api(path, data) {
  const options = data ? {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
  } : {};
  const response = await fetch("/api/" + path,options);
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) setAdmin(false);
    throw new Error(result.error || "Permintaan gagal. Coba lagi.");
  }
  return result;
}

async function openAdmin(item = null) {
  editing = item;
  bookForm.reset();
  removeCover = false;
  bookForm.querySelector(".primary").textContent = item ? "Simpan perubahan" : "Simpan buku";
  bookForm.querySelector("option[data-extra]")?.remove();
  if (item) {
    if (!categories.includes(item.category)) {
      const option = new Option(item.category,item.category);
      option.dataset.extra = "true";
      bookForm.elements.category.add(option);
    }
    for (const field of bookForm.elements) {
      if (field.name) field.value = item[field.name] ?? "";
    }
    if (item.image) {
      preview.src = item.image;
      preview.hidden = clearCover.hidden = false;
    }
  }
  if (!hosted) {
    $("#local-help").showModal();
    return;
  }
  try {
    setAdmin((await api("session")).active);
    adminDialog.showModal();
    adminDialog.scrollTop = 0;
  } catch {
    $("#local-help").showModal();
  }
}

$("#add").onclick = () => openAdmin();
$("#edit-item").onclick = () => openAdmin(byId.get(detail.dataset.id));
$("#delete-item").onclick = async event => {
  const item = byId.get(detail.dataset.id);
  const note = item.variants?.length ? " Varian terkait tetap tersedia sebagai entri terpisah." : "";
  if (!confirm('Hapus "' + item.title + '" dari katalog?' + note)) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api("books/delete",{id:item.id});
    location.reload();
  } catch (error) {
    alert(error.message);
  } finally {
    button.disabled = false;
  }
};
$("#dismiss-admin").onclick = () => adminDialog.close();
$("#choose-item").onclick = () => {
  adminDialog.close();
  if (!$("#statistics").hidden) showScope("books");
  $("#query").focus();
};
adminDialog.onclose = () => {
  signIn.reset();
  bookForm.reset();
};

async function runAction(button, action) {
  message.textContent = "";
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    message.textContent = error.message;
    message.scrollIntoView({block:"nearest"});
  } finally {
    button.disabled = false;
  }
}

signIn.onsubmit = event => {
  event.preventDefault();
  runAction(event.submitter,async () => {
    const data = Object.fromEntries(new FormData(signIn));
    signIn.elements.password.value = "";
    await api("login",data);
    signIn.reset();
    setAdmin(true);
    bookForm.elements.title.focus();
  });
};

$("#logout").onclick = event => runAction(event.currentTarget,async () => {
  await api("logout",{});
  setAdmin(false);
  adminDialog.close();
});

const coverInput = $("#book-cover");
const preview = $("#cover-preview");
const clearCover = $("#clear-cover");

function resetCover() {
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.removeAttribute("src");
  preview.hidden = clearCover.hidden = true;
  coverInput.value = "";
}

bookForm.addEventListener("reset",resetCover);
clearCover.onclick = () => {
  resetCover();
  removeCover = true;
  coverInput.focus();
};
coverInput.onchange = () => {
  const file = coverInput.files[0];
  message.textContent = "";
  if (!file) return resetCover();
  if (file.size > (cloud ? 3 : 5) * 1024 * 1024 || !["image/jpeg","image/png","image/webp"].includes(file.type)) {
    resetCover();
    message.textContent = $("#cover-help").textContent;
    return;
  }
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.src = URL.createObjectURL(file);
  preview.hidden = clearCover.hidden = false;
};
preview.onerror = () => {
  resetCover();
  message.textContent = "Gambar tidak dapat dibuka. Pilih sampul lain.";
};

function readCover(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("Gagal membaca sampul. Pilih kembali gambar."));
    reader.readAsDataURL(file);
  });
}

bookForm.onsubmit = event => {
  event.preventDefault();
  runAction(event.submitter,async () => {
    const data = Object.fromEntries(new FormData(bookForm));
    const file = coverInput.files[0];
    if (file) data.cover = await readCover(file);
    if (editing) data.id = editing.id;
    if (removeCover && !file) data.removeCover = true;
    const result = await api(editing ? "books/update" : "books",data);
    sessionStorage.setItem("usk-new",result.id);
    history.replaceState(null,"",location.pathname);
    location.reload();
  });
};

if (hosted) {
  api("session").then(result => setAdmin(result.active)).catch(() => setAdmin(false));
  const created = sessionStorage.getItem("usk-new");
  if (created && byId.has(created)) {
    sessionStorage.removeItem("usk-new");
    openItem(byId.get(created));
  }
  if (location.hash === "#tambah") {
    history.replaceState(null,"",location.pathname);
    openAdmin();
  }
}

$("#export-pdf").onclick = async event => {
  if (!hosted) {
    $("#local-help").showModal();
    return;
  }
  const button = event.currentTarget;
  const ids = results().map(row => row.id);
  if (!ids.length) return;
  const query = $("#query").value.trim();
  const terms = [scopeTitles[scope], $("#order").selectedOptions[0].textContent];
  if (query) terms.push("Pencarian " + query);
  for (const facet of facets) {
    const values = [...selected[facet.key]];
    if (values.length) terms.push(facet.title + " " + values.join(", "));
  }
  button.disabled = true;
  const label = button.innerHTML;
  button.textContent = "Menyiapkan PDF...";
  try {
    const response = await fetch("/api/pdf",{
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ids,note:terms.join("  /  ")})
    });
    if (!response.ok) throw new Error("Gagal membuat PDF. Muat ulang katalog dan coba lagi.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = "USK-Press-" + ids.length + "-entri.pdf";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  } catch (error) {
    alert(error.message);
  } finally {
    button.innerHTML = label;
    button.disabled = !results().length;
  }
};
