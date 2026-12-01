const auth = document.querySelector("#auth");
const board = document.querySelector("#board");
const list = document.querySelector("#list");
const msg = document.querySelector("#auth-msg");
const who = document.querySelector("#who");

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo completar.");
  return data;
}

function showBoard(profile) {
  auth.hidden = true;
  board.hidden = false;
  who.textContent = profile.fullName;
  load();
}

async function load(q = "") {
  const data = await api(`/api/objects?q=${encodeURIComponent(q)}`);
  list.innerHTML = "";
  if (data.objects.length === 0) {
    list.innerHTML = "<p>Todavía no hay objetos. Registra el primero.</p>";
    return;
  }
  for (const object of data.objects) {
    const card = document.createElement("article");
    const status = object.warranty ? object.warranty.status : "sin garantía";
    card.innerHTML = `<h2>${object.name}</h2><p class="meta">${object.publicCode} · ${object.brand ?? ""} ${object.model ?? ""} · ${status}</p>`;
    const qr = document.createElement("button");
    qr.type = "button";
    qr.textContent = "Ver QR y ficha pública";
    qr.addEventListener("click", async () => {
      const data = await api(`/api/objects/${object.id}/qr`);
      card.insertAdjacentHTML("beforeend", `${data.svg}<p><a href="/q/${object.publicCode}" target="_blank">Abrir la ficha que ve quien escanea</a></p>`);
      qr.disabled = true;
    });
    card.append(qr);
    list.append(card);
  }
}

document.querySelector("#register").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    await api("/api/register", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) });
    const profile = await api("/api/login", { method: "POST", body: JSON.stringify({ email: form.get("email"), password: form.get("password") }) });
    showBoard(profile);
  } catch (error) {
    msg.textContent = error.message;
  }
});

document.querySelector("#login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    showBoard(await api("/api/login", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) }));
  } catch (error) {
    msg.textContent = error.message;
  }
});

document.querySelector("#create").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const body = Object.fromEntries(form);
  if (body.purchasePrice === "") delete body.purchasePrice;
  await api("/api/objects", { method: "POST", body: JSON.stringify(body) });
  event.target.reset();
  load();
});

document.querySelector("#search").addEventListener("submit", (event) => {
  event.preventDefault();
  load(new FormData(event.target).get("q"));
});

document.querySelector("#logout").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST", body: "{}" });
  location.reload();
});
