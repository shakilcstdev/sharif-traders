const C_KEY = "sharif_tin_shop_customers_v2";
const P_KEY = "sharif_tin_shop_profit_v2";
const S_KEY = "sharif_tin_shop_stock_v1";
const DARK_KEY = "sharif_tin_shop_dark";

let customers = [];
let profits = [];
let stock = [];
let editingCustomerId = null;
let editingStockId = null;
let editingTxId = null;
let activeCustomerId = null;
let currentFilter = "all";
let currentSort = "due_desc";
let histTxs = [];
let reopenHistoryAfterTx = false;
let calcExpr = "";
let lastResult = null;

const $ = id => document.getElementById(id);

const TX_LABELS = {
  due: "টিন/মাল নিলো (বাকি)",
  received: "টাকা জমা দিলো",
  returned: "টিন/মাল ফেরত দিলো",
  given: "কাস্টমারকে টাকা দিলাম / অগ্রিম"
};

function uid(){
  return crypto.randomUUID ? crypto.randomUUID() : Date.now() + Math.random().toString(16).slice(2);
}
function money(n){
  return "৳ " + Number(n || 0).toLocaleString("bn-BD", { maximumFractionDigits: 2 });
}
function numBn(n){
  return Number(n || 0).toLocaleString("bn-BD", { maximumFractionDigits: 2 });
}
function safe(s){
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function toast(msg){
  const t = $("toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.style.display = "none", 3800);
}
function dateStr(d){
  return new Date(d).toLocaleString("bn-BD", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}
function cleanFile(s){
  return String(s || "").replace(/[\\/:*?"<>|]/g, "_").trim() || "customer";
}

/* ================= ব্যালেন্স ================= */
function getBalance(c){
  return (c.transactions || []).reduce((bal, t) => {
    if(t.type === "due") return bal + Number(t.amount || 0);
    if(t.type === "given") return bal + Number(t.amount || 0);
    if(t.type === "received") return bal - Number(t.amount || 0);
    if(t.type === "returned") return bal - Number(t.amount || 0);
    return bal;
  }, 0);
}

function getDaysDue(c){
  const bal = getBalance(c);
  if(bal <= 0) return 0;
  const txs = c.transactions || [];
  if(!txs.length) return 0;
  let lastPay = null;
  txs.forEach(t => {
    if(t.type === "received"){
      const d = new Date(t.date);
      if(!lastPay || d > lastPay) lastPay = d;
    }
  });
  if(!lastPay){
    const sorted = txs.map(t => new Date(t.date)).sort((a,b) => a - b);
    lastPay = sorted[0];
  }
  const diff = Math.floor((Date.now() - lastPay.getTime()) / 86400000);
  return Math.max(diff, 0);
}

function saveCustomers(){
  localStorage.setItem(C_KEY, JSON.stringify(customers));
  renderAll();
}
function saveProfits(){
  localStorage.setItem(P_KEY, JSON.stringify(profits));
  renderProfit();
}
function saveStock(){
  localStorage.setItem(S_KEY, JSON.stringify(stock));
  renderStock();
}

/* ================= স্টক অটো আপডেট ================= */
function stockDelta(tx){
  if(!tx || !tx.tinType) return 0;
  if(tx.type === "due" && Number(tx.pcsQty || 0) > 0) return -Number(tx.pcsQty);
  if(tx.type === "returned" && Number(tx.pcsQty || 0) > 0) return +Number(tx.pcsQty);
  return 0;
}
function applyStock(tx){
  const delta = stockDelta(tx);
  if(!delta) return null;
  const key = tx.tinType.trim().toLowerCase();
  const item = stock.find(s => s.name.trim().toLowerCase() === key);
  if(!item) return null;
  item.qty = Number(item.qty || 0) + delta;
  return item;
}
function undoStock(tx){
  const delta = stockDelta(tx);
  if(!delta) return null;
  const key = tx.tinType.trim().toLowerCase();
  const item = stock.find(s => s.name.trim().toLowerCase() === key);
  if(!item) return null;
  item.qty = Number(item.qty || 0) - delta;
  return item;
}

/* ================= রেন্ডার সব ================= */
function renderAll(){
  let totalDue = 0, dueCount = 0, outCount = 0;
  let totalReceived = 0, totalTakenAmount = 0;
  let totalBans = 0, totalPcs = 0;

  customers.forEach(c => {
    const bal = getBalance(c);
    if(bal > 0){ totalDue += bal; dueCount++; }
    else if(bal <= 0 && (c.transactions || []).length > 0){ outCount++; }

    (c.transactions || []).forEach(t => {
      if(t.type === "received") totalReceived += Number(t.amount || 0);
      if(t.type === "due"){
        totalTakenAmount += Number(t.amount || 0);
        totalBans += Number(t.banQty || 0);
        totalPcs += Number(t.pcsQty || 0);
      }
    });
  });

  $("statDue").textContent = money(totalDue);
  $("statDueCount").textContent = numBn(dueCount) + " জনের কাছে বাকি";
  $("statReceived").textContent = money(totalReceived);
  $("statTaken").textContent = money(totalTakenAmount);
  $("statTinSummary").textContent = numBn(totalBans) + " বান · " + numBn(totalPcs) + " টিন";
  $("statCustomers").textContent = numBn(customers.length) + " জন";
  $("statOutCount").textContent = "OUT: " + numBn(outCount) + " জন";

  renderToday();
  renderCustomerList();
}

function renderToday(){
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const end = start + 86400000;

  let due = 0, received = 0, count = 0;
  customers.forEach(c => {
    (c.transactions || []).forEach(t => {
      const d = new Date(t.date).getTime();
      if(d >= start && d < end){
        count++;
        const amt = Number(t.amount || 0);
        if(t.type === "due") due += amt;
        if(t.type === "received") received += amt;
      }
    });
  });

  $("todayReceived").textContent = money(received);
  $("todayDue").textContent = money(due);
  $("todayCount").textContent = numBn(count) + " টি";
}

function getCustomerTinSummary(c){
  const dues = (c.transactions || []).filter(t => t.type === "due");
  if(!dues.length) return "";
  let bans = 0, pcs = 0;
  const types = new Set();
  dues.forEach(t => {
    bans += Number(t.banQty || 0);
    pcs += Number(t.pcsQty || 0);
    if(t.tinType) types.add(t.tinType);
  });
  const latest = dues[0];
  const typeText = types.size ? [...types].join(", ") : "টিন";
  let line1 = `মোট নিয়েছে: <b>${numBn(bans)} বান</b>, <b>${numBn(pcs)} টিন/পিস</b> (${safe(typeText)})`;
  let line2 = "";
  if(latest && (latest.tinType || latest.banQty || latest.pcsQty)){
    line2 = `<br>শেষ এন্ট্রি: <b>${safe(latest.tinType || "টিন")}</b> — ${numBn(latest.banQty || 0)} বান, ${numBn(latest.pcsQty || 0)} টিন @ ${money(latest.rate || latest.amount)}`;
  }
  return `<div class="c-tin-info">${line1}${line2}</div>`;
}

function renderCustomerList(){
  const q = ($("searchInput").value || "").trim().toLowerCase();

  let list = customers.filter(c => {
    const matchText = (c.name + " " + (c.phone || "") + " " + (c.address || "")).toLowerCase().includes(q);
    if(!matchText) return false;
    const bal = getBalance(c);
    const isOut = bal <= 0 && (c.transactions || []).length > 0;
    const isDue = bal > 0;
    if(currentFilter === "due") return isDue;
    if(currentFilter === "out") return isOut;
    return true;
  });

  if(currentSort === "due_desc") list.sort((a,b) => getBalance(b) - getBalance(a));
  else if(currentSort === "due_asc") list.sort((a,b) => getBalance(a) - getBalance(b));
  else if(currentSort === "name") list.sort((a,b) => a.name.localeCompare(b.name, "bn"));
  else if(currentSort === "recent"){
    const lastDate = c => {
      const txs = c.transactions || [];
      if(!txs.length) return 0;
      return Math.max(...txs.map(t => new Date(t.date).getTime()));
    };
    list.sort((a,b) => lastDate(b) - lastDate(a));
  }

  const wrap = $("customerList");
  if(!list.length){
    wrap.innerHTML = customers.length
      ? `<p class="muted" style="padding:24px;text-align:center">এই ফিল্টারে কোনো কাস্টমার নেই।</p>`
      : `<p class="muted" style="padding:24px;text-align:center">এখনো কোনো কাস্টমার নেই। উপরে <b>+ নতুন কাস্টমার</b> চাপুন।</p>`;
    return;
  }

  wrap.innerHTML = list.map(c => {
    const bal = getBalance(c);
    const isOut = bal <= 0 && (c.transactions || []).length > 0;
    const cls = bal > 0 ? "due" : (isOut ? "out" : "");
    let takenSum = 0, paidSum = 0;
    (c.transactions || []).forEach(t => {
      if(t.type === "due") takenSum += Number(t.amount || 0);
      if(t.type === "received") paidSum += Number(t.amount || 0);
    });
    const badge = bal > 0
      ? `<span class="badge due">বাকি</span>`
      : (isOut ? `<span class="badge out">OUT ✅</span>` : "");
    const days = getDaysDue(c);
    const daysBadge = (bal > 0 && days > 0)
      ? `<div><span class="days-badge">${numBn(days)} দিন ধরে বাকি</span></div>`
      : "";
    const phonePart = c.phone
      ? `<a class="tel-link" href="tel:${safe(c.phone)}">${safe(c.phone)}</a>`
      : "মোবাইল নেই";
    return `
      <div class="customer-card ${cls}">
        <div class="c-card-top">
          <div>
            <div class="c-name">${safe(c.name)} ${badge}</div>
            <div class="c-meta">${phonePart}${c.address ? " · " + safe(c.address) : ""}</div>
            ${daysBadge}
          </div>
          <div style="text-align:right">
            <div class="muted" style="font-size:12px">ব্যালেন্স</div>
            <div style="font-size:18px;font-weight:800" class="${bal > 0 ? "text-red" : "text-green"}">
              ${bal > 0 ? money(bal) : "৳ ০"}
            </div>
          </div>
        </div>
        ${getCustomerTinSummary(c)}
        <div class="c-balance-row">
          <span>টিন নিয়েছে: <b class="text-amber">${money(takenSum)}</b></span>
          <span>টাকা জমা: <b class="text-green">${money(paidSum)}</b></span>
        </div>
        <div class="c-actions">
          <button class="btn-primary" onclick="openTxModal('${c.id}')">+ লেনদেন</button>
          <button class="btn-green" onclick="openHistory('${c.id}')">📋 হিসাব</button>
          ${c.phone ? `<button class="btn-wa" onclick="sendWhatsApp('${c.id}')">📱 WhatsApp</button>` : ""}
          ${bal > 0 ? `<button class="btn-green" onclick="settleFull('${c.id}')">✅ সম্পূর্ণ পরিশোধ</button>` : ""}
          <button class="btn-excel" onclick="exportOneCustomerExcel('${c.id}')">📊 Excel</button>
          <button class="btn-gray" onclick="openEditCustomer('${c.id}')">✏️ এডিট</button>
          <button class="btn-danger" onclick="deleteCustomer('${c.id}')">🗑️</button>
        </div>
      </div>
    `;
  }).join("");
}

/* ================= কাস্টমার CRUD ================= */
$("addCustomerBtn").onclick = () => openNewCustomer();
function openNewCustomer(){
  editingCustomerId = null;
  $("customerHeading").textContent = "নতুন কাস্টমার";
  $("cName").value = "";
  $("cPhone").value = "";
  $("cAddress").value = "";
  $("customerModal").showModal();
}
function openEditCustomer(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  editingCustomerId = id;
  $("customerHeading").textContent = "কাস্টমার এডিট";
  $("cName").value = c.name || "";
  $("cPhone").value = c.phone || "";
  $("cAddress").value = c.address || "";
  $("customerModal").showModal();
}
$("cancelCustomer").onclick = () => $("customerModal").close();
$("customerForm").onsubmit = e => {
  e.preventDefault();
  const name = $("cName").value.trim();
  if(!name) return;
  const data = {
    name,
    phone: $("cPhone").value.trim(),
    address: $("cAddress").value.trim()
  };
  if(editingCustomerId){
    const c = customers.find(x => x.id === editingCustomerId);
    if(c) Object.assign(c, data);
    toast("কাস্টমার আপডেট হয়েছে ✅");
  } else {
    customers.unshift({ id: uid(), ...data, transactions: [] });
    toast("নতুন কাস্টমার যোগ হয়েছে ✅");
  }
  $("customerModal").close();
  saveCustomers();
};
function deleteCustomer(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  if(!confirm(`"${c.name}" এর সব হিসাব মুছে ফেলবেন?`)) return;
  customers = customers.filter(x => x.id !== id);
  saveCustomers();
  toast("কাস্টমার ডিলিট হয়েছে");
}

/* ================= লেনদেন ================= */
function openTxModal(customerId, txId){
  const c = customers.find(x => x.id === customerId);
  if(!c) return;
  activeCustomerId = customerId;
  $("txCustomerName").textContent = "কাস্টমার: " + c.name;

  if(txId){
    const tx = (c.transactions || []).find(t => t.id === txId);
    if(!tx) return;
    editingTxId = txId;
    $("txModalTitle").textContent = "লেনদেন এডিট";
    $("txType").value = tx.type;
    $("txTinType").value = tx.tinType || "";
    $("txBan").value = tx.banQty || "";
    $("txPcs").value = tx.pcsQty || "";
    $("txRate").value = tx.rate || "";
    $("txRateUnit").value = tx.rateUnit || "pcs";
    $("txAmount").value = tx.amount || "";
    $("txNote").value = tx.note || "";
  } else {
    editingTxId = null;
    $("txModalTitle").textContent = "নতুন লেনদেন";
    $("txType").value = "due";
    $("txTinType").value = "";
    $("txBan").value = "";
    $("txPcs").value = "";
    $("txRate").value = "";
    $("txRateUnit").value = "pcs";
    $("txAmount").value = "";
    $("txNote").value = "";
  }
  toggleTinFields();
  $("txModal").showModal();
}

function toggleTinFields(){
  const type = $("txType").value;
  const show = (type === "due" || type === "returned");
  $("tinFields").style.display = show ? "block" : "none";
}
$("txType").onchange = toggleTinFields;

function autoCalcAmount(){
  const type = $("txType").value;
  if(type !== "due" && type !== "returned") return;
  const ban = Number($("txBan").value || 0);
  const pcs = Number($("txPcs").value || 0);
  const rate = Number($("txRate").value || 0);
  const unit = $("txRateUnit").value;
  if(!rate) return;
  let total = 0;
  if(unit === "ban"){
    total = ban * rate;
    if(!ban && pcs) total = pcs * rate;
  } else {
    total = pcs * rate;
    if(!pcs && ban) total = ban * rate;
  }
  if(total > 0) $("txAmount").value = total;
}
["txBan", "txPcs", "txRate", "txRateUnit"].forEach(id => {
  $(id).addEventListener("input", autoCalcAmount);
  $(id).addEventListener("change", autoCalcAmount);
});

function findLastRate(tinType){
  const key = (tinType || "").trim().toLowerCase();
  if(!key) return 0;
  let best = null;
  customers.forEach(c => {
    (c.transactions || []).forEach(t => {
      if(t.tinType && t.tinType.trim().toLowerCase() === key && Number(t.rate || 0) > 0){
        if(!best || new Date(t.date) > new Date(best.date)) best = t;
      }
    });
  });
  return best ? Number(best.rate) : 0;
}

$("txTinType").addEventListener("input", () => {
  const r = findLastRate($("txTinType").value);
  if(r > 0){
    $("txRate").placeholder = "শেষ রেট: " + r;
    if(!$("txRate").value){
      $("txRate").value = r;
      autoCalcAmount();
    }
  }
});

$("cancelTx").onclick = () => $("txModal").close();

$("txForm").onsubmit = e => {
  e.preventDefault();
  const c = customers.find(x => x.id === activeCustomerId);
  if(!c) return;
  const type = $("txType").value;
  const amount = Number($("txAmount").value || 0);
  if(amount <= 0){ toast("সঠিক টাকার পরিমাণ দিন"); return; }

  const newTx = {
    id: editingTxId || uid(),
    type,
    amount,
    tinType: $("txTinType").value.trim(),
    banQty: Number($("txBan").value || 0),
    pcsQty: Number($("txPcs").value || 0),
    rate: Number($("txRate").value || 0),
    rateUnit: $("txRateUnit").value,
    note: $("txNote").value.trim(),
    date: new Date().toISOString()
  };

  let msg = "লেনদেন সেভ হয়েছে ✅";

  if(editingTxId){
    const oldIdx = (c.transactions || []).findIndex(t => t.id === editingTxId);
    if(oldIdx >= 0){
      undoStock(c.transactions[oldIdx]);
      newTx.date = c.transactions[oldIdx].date;
      c.transactions[oldIdx] = newTx;
    }
    msg = "লেনদেন আপডেট হয়েছে ✅";
  } else {
    c.transactions = c.transactions || [];
    c.transactions.unshift(newTx);
  }

  const affected = applyStock(newTx);
  if(affected && affected.qty < 0){
    msg = `⚠️ ${affected.name} স্টক শেষ! (${numBn(affected.qty)} ${affected.unit})`;
  }

  saveStock();
  $("txModal").close();
  saveCustomers();
  toast(msg);

  if(reopenHistoryAfterTx && activeCustomerId){
    reopenHistoryAfterTx = false;
    openHistory(activeCustomerId);
  }
};

/* ================= ইতিহাস ================= */
function openHistory(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  activeCustomerId = id;
  histTxs = c.transactions || [];

  const bal = getBalance(c);
  let totalBan = 0, totalPcs = 0, totalTaken = 0, totalPaid = 0;
  histTxs.forEach(t => {
    if(t.type === "due"){
      totalBan += Number(t.banQty || 0);
      totalPcs += Number(t.pcsQty || 0);
      totalTaken += Number(t.amount || 0);
    }
    if(t.type === "received") totalPaid += Number(t.amount || 0);
  });

  $("historyTitle").textContent = c.name + " — সম্পূর্ণ হিসাব";
  $("historySub").textContent = (c.phone || "মোবাইল নেই") + (c.address ? " · " + c.address : "");

  $("historySummary").innerHTML = `
    <div class="h-box">
      <span>মোট টিন নিয়েছে</span>
      <b>${numBn(totalBan)} বান · ${numBn(totalPcs)} টিন</b>
    </div>
    <div class="h-box">
      <span>মোট বিল (৳)</span>
      <b class="text-amber">${money(totalTaken)}</b>
    </div>
    <div class="h-box">
      <span>মোট জমা দিয়েছে</span>
      <b class="text-green">${money(totalPaid)}</b>
    </div>
    <div class="h-box" style="grid-column:span 3;background:${bal > 0 ? "var(--red-light)" : "var(--green-light)"}">
      <span>বর্তমান অবস্থা</span>
      <b class="${bal > 0 ? "text-red" : "text-green"}">
        ${bal > 0 ? "বাকি আছে: " + money(bal) : "OUT — হিসাব পরিষ্কার ✅"}
      </b>
    </div>
  `;

  $("histFrom").value = "";
  $("histTo").value = "";
  renderHistoryList();

  if(!$("historyModal").open) $("historyModal").showModal();
}

function renderHistoryList(){
  const fromVal = $("histFrom").value;
  const toVal = $("histTo").value;
  const from = fromVal ? new Date(fromVal + "T00:00:00") : null;
  const to = toVal ? new Date(toVal + "T23:59:59") : null;

  const filtered = histTxs.filter(t => {
    const d = new Date(t.date);
    if(from && d < from) return false;
    if(to && d > to) return false;
    return true;
  });

  if(!filtered.length){
    $("historyList").innerHTML = `<p class="muted" style="padding:20px;text-align:center">${histTxs.length ? "এই তারিখে কোনো লেনদেন নেই" : "কোনো লেনদেন নেই।"}</p>`;
    return;
  }

  $("historyList").innerHTML = filtered.map(t => {
    let detail = "";
    if(t.type === "due" || t.type === "returned"){
      const parts = [];
      if(t.tinType) parts.push("টিন: <b>" + safe(t.tinType) + "</b>");
      if(t.banQty) parts.push(numBn(t.banQty) + " বান");
      if(t.pcsQty) parts.push(numBn(t.pcsQty) + " টিন/পিস");
      if(t.rate) parts.push("রেট: " + money(t.rate) + (t.rateUnit === "ban" ? " / বান" : " / টিন"));
      if(t.note) parts.push("নোট: " + safe(t.note));
      detail = parts.join(" · ");
    } else {
      detail = t.note ? "নোট: " + safe(t.note) : "";
    }
    const sign = (t.type === "due" || t.type === "given") ? "+" : "-";
    return `
      <div class="h-item ${t.type}">
        <div class="h-top">
          <span>${TX_LABELS[t.type] || t.type}</span>
          <span>${sign}${money(t.amount)}</span>
        </div>
        ${detail ? `<div class="h-detail">${detail}</div>` : ""}
        <div class="h-date">${dateStr(t.date)}</div>
        <div class="h-actions">
          <button class="btn-gray" onclick="editTx('${t.id}')">✏️ এডিট</button>
          <button class="btn-danger" onclick="deleteTx('${t.id}')">🗑️ মুছুন</button>
        </div>
      </div>
    `;
  }).join("");
}

$("histFrom").onchange = renderHistoryList;
$("histTo").onchange = renderHistoryList;
$("clearHistFilter").onclick = () => {
  $("histFrom").value = "";
  $("histTo").value = "";
  renderHistoryList();
};
$("closeHistory").onclick = () => $("historyModal").close();

function editTx(txId){
  reopenHistoryAfterTx = true;
  $("historyModal").close();
  openTxModal(activeCustomerId, txId);
}

function deleteTx(txId){
  const c = customers.find(x => x.id === activeCustomerId);
  if(!c) return;
  if(!confirm("এই লেনদেনটি মুছে ফেলবেন?")) return;
  const tx = (c.transactions || []).find(t => t.id === txId);
  if(!tx) return;
  undoStock(tx);
  c.transactions = (c.transactions || []).filter(t => t.id !== txId);
  saveStock();
  saveCustomers();
  openHistory(activeCustomerId);
  toast("লেনদেন মুছে ফেলা হয়েছে");
}

/* ================= সম্পূর্ণ পরিশোধ ================= */
function settleFull(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  const bal = getBalance(c);
  if(bal <= 0){ toast("কোনো বাকি নেই"); return; }
  if(!confirm(`${c.name} এর সম্পূর্ণ ${money(bal)} টাকা জমা হিসেবে যোগ করবেন?`)) return;
  c.transactions = c.transactions || [];
  c.transactions.unshift({
    id: uid(),
    type: "received",
    amount: bal,
    tinType: "",
    banQty: 0,
    pcsQty: 0,
    rate: 0,
    rateUnit: "pcs",
    note: "সম্পূর্ণ পরিশোধ",
    date: new Date().toISOString()
  });
  saveCustomers();
  toast("সম্পূর্ণ পরিশোধ হয়েছে ✅");
}

/* ================= WhatsApp ================= */
function sendWhatsApp(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  if(!c.phone){ toast("মোবাইল নম্বর নেই"); return; }
  const bal = getBalance(c);
  if(bal <= 0){ toast("এই কাস্টমারের কোনো বাকি নেই"); return; }

  let bans = 0, pcs = 0;
  const types = new Set();
  (c.transactions || []).forEach(t => {
    if(t.type === "due"){
      bans += Number(t.banQty || 0);
      pcs += Number(t.pcsQty || 0);
      if(t.tinType) types.add(t.tinType);
    }
  });
  const parts = [];
  if(bans) parts.push(numBn(bans) + " বান");
  if(pcs) parts.push(numBn(pcs) + " টিন");
  let tinLine = "";
  if(parts.length){
    tinLine = "\nটিন: " + (types.size ? [...types].join(", ") + " — " : "") + parts.join(", ");
  }

  const msg = `আসসালামু আলাইকুম ${c.name},\n\nশরীফ ট্রেডার্স (টিনের দোকান)\nআপনার বাকি: ${money(bal)}${tinLine}\n\nঅনুগ্রহ করে টাকা পরিশোধ করুন। ধন্যবাদ।`;

  let phone = c.phone.replace(/\D/g, "");
  if(phone.length === 11 && phone.startsWith("0")) phone = "88" + phone;
  else if(phone.length === 10) phone = "880" + phone;
  else if(!phone.startsWith("88")) phone = "88" + phone;

  const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  window.open(url, "_blank");
}

/* ================= রসিদ প্রিন্ট ================= */
$("printReceiptBtn").onclick = () => {
  const c = customers.find(x => x.id === activeCustomerId);
  if(!c) return;
  const bal = getBalance(c);
  const txs = c.transactions || [];
  const rows = txs.map(t => {
    let desc = TX_LABELS[t.type] || t.type;
    if(t.tinType) desc += ` — ${t.tinType}`;
    if(t.banQty) desc += ` · ${t.banQty} বান`;
    if(t.pcsQty) desc += ` · ${t.pcsQty} টিন`;
    if(t.note) desc += ` (${t.note})`;
    return `<tr><td>${safe(desc)}</td><td>${dateStr(t.date)}</td><td style="text-align:right">${money(t.amount)}</td></tr>`;
  }).join("");

  const w = window.open("", "_blank");
  if(!w){ toast("পপআপ অনুমতি দিন"); return; }
  w.document.write(`
    <html lang="bn"><head><meta charset="UTF-8"><title>রসিদ — ${safe(c.name)}</title>
    <style>
      body{font-family:"Hind Siliguri","Segoe UI",sans-serif;padding:24px;color:#183629}
      h1{color:#087b50;margin:0}
      .shop{border-bottom:3px solid #087b50;padding-bottom:10px;margin-bottom:16px}
      .muted{color:#667085;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-top:14px}
      th,td{border:1px solid #d0d5dd;padding:8px;font-size:13px;text-align:left}
      th{background:#e7f8ef}
      .total{margin-top:16px;padding:12px;background:${bal > 0 ? "#fee4e2" : "#e7f8ef"};border-radius:8px;font-weight:800;text-align:center}
    </style></head><body>
      <div class="shop"><h1>🏪 শরীফ ট্রেডার্স (টিনের দোকান)</h1><div>মালিক: শরীফ মিয়া</div><div class="muted">রসিদ তৈরি: ${dateStr(new Date())}</div></div>
      <h3>কাস্টমার: ${safe(c.name)}</h3>
      <div class="muted">${safe(c.phone || "")} ${c.address ? "· " + safe(c.address) : ""}</div>
      <table><tr><th>বিবরণ (কী টিন / কয় বান / কয় টিন)</th><th>তারিখ</th><th style="text-align:right">টাকা</th></tr>
      ${rows || `<tr><td colspan="3">কোনো লেনদেন নেই</td></tr>`}</table>
      <div class="total">${bal > 0 ? "মোট বাকি: " + money(bal) : "হিসাব পরিষ্কার — OUT ✅"}</div>
    </body></html>
  `);
  w.document.close();
  w.print();
};

/* ================= বাকির তালিকা প্রিন্ট ================= */
$("dueListBtn").onclick = () => {
  const dueList = customers.filter(c => getBalance(c) > 0).sort((a,b) => getBalance(b) - getBalance(a));
  if(!dueList.length){ toast("কোনো বাকি নেই ✅"); return; }

  let total = 0;
  const rows = dueList.map((c, i) => {
    const bal = getBalance(c);
    total += bal;
    let bans = 0, pcs = 0;
    const types = new Set();
    (c.transactions || []).forEach(t => {
      if(t.type === "due"){
        bans += Number(t.banQty || 0);
        pcs += Number(t.pcsQty || 0);
        if(t.tinType) types.add(t.tinType);
      }
    });
    const tinDesc = [
      types.size ? [...types].join(", ") : "",
      bans ? bans + " বান" : "",
      pcs ? pcs + " টিন" : ""
    ].filter(Boolean).join(" · ");
    return `<tr>
      <td>${i+1}</td>
      <td>${safe(c.name)}</td>
      <td>${safe(c.phone || "-")}</td>
      <td>${safe(tinDesc || "-")}</td>
      <td style="text-align:right;font-weight:700">${money(bal)}</td>
    </tr>`;
  }).join("");

  const w = window.open("", "_blank");
  if(!w){ toast("পপআপ অনুমতি দিন"); return; }
  w.document.write(`
    <html lang="bn"><head><meta charset="UTF-8"><title>বাকির তালিকা</title>
    <style>
      body{font-family:"Hind Siliguri","Segoe UI",sans-serif;padding:20px;color:#183629}
      h1{color:#087b50;margin:0;font-size:22px}
      .shop{border-bottom:3px solid #087b50;padding-bottom:10px;margin-bottom:16px}
      .muted{color:#667085;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-top:14px}
      th,td{border:1px solid #d0d5dd;padding:8px;font-size:13px;text-align:left}
      th{background:#e7f8ef}
      .total{margin-top:14px;padding:12px;background:#fee4e2;border-radius:8px;font-weight:800;text-align:center;font-size:16px;color:#c0392b}
    </style></head><body>
      <div class="shop"><h1>🏪 শরীফ ট্রেডার্স (টিনের দোকান)</h1>
      <div>মালিক: শরীফ মিয়া</div>
      <div class="muted">বাকির তালিকা · ${dateStr(new Date())}</div></div>
      <table>
        <tr><th>#</th><th>নাম</th><th>মোবাইল</th><th>টিনের বিবরণ</th><th style="text-align:right">বাকি (৳)</th></tr>
        ${rows}
      </table>
      <div class="total">মোট বাকি: ${money(total)} (${dueList.length} জনের কাছে)</div>
    </body></html>
  `);
  w.document.close();
  w.print();
};

/* ================= Excel ================= */
function forceDownload(blob, filename){
  try{
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
    return true;
  }catch(e){ return false; }
}
function downloadCSV(rows, filename){
  const csv = rows.map(r => r.map(v => {
    const s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  return forceDownload(blob, filename);
}

function exportOneCustomerExcel(id){
  const c = customers.find(x => x.id === id);
  if(!c) return;
  const bal = getBalance(c);
  const txs = c.transactions || [];
  const infoRows = [
    ["শরীফ ট্রেডার্স (টিনের দোকান)"],
    ["মালিক: শরীফ মিয়া"],
    [],
    ["কাস্টমারের নাম", c.name],
    ["মোবাইল", c.phone || ""],
    ["ঠিকানা", c.address || ""],
    ["রিপোর্টের তারিখ", dateStr(new Date())],
    [],
    ["বর্তমান ব্যালেন্স", bal],
    ["অবস্থা", bal > 0 ? "বাকি আছে" : "OUT — হিসাব পরিষ্কার"]
  ];
  const txRows = [
    ["ধরন", "কী টিন", "কয় বান", "কয় টিন/পিস", "রেট (৳)", "মোট টাকা (৳)", "নোট", "তারিখ"]
  ];
  txs.forEach(t => {
    txRows.push([
      TX_LABELS[t.type] || t.type,
      t.tinType || "",
      t.banQty || 0,
      t.pcsQty || 0,
      t.rate || 0,
      t.amount || 0,
      t.note || "",
      dateStr(t.date)
    ]);
  });
  const base = "হিসাব-" + cleanFile(c.name) + "-" + new Date().toISOString().slice(0,10);
  if(window.XLSX){
    try{
      const wb = XLSX.utils.book_new();
      const s1 = XLSX.utils.aoa_to_sheet(infoRows);
      s1["!cols"] = [{ wch: 24 }, { wch: 32 }];
      XLSX.utils.book_append_sheet(wb, s1, "তথ্য");
      const s2 = XLSX.utils.aoa_to_sheet(txRows);
      s2["!cols"] = [{ wch: 26 }, { wch: 18 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 24 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, s2, "লেনদেন");
      XLSX.writeFile(wb, base + ".xlsx");
      toast(c.name + " এর Excel ডাউনলোড হয়েছে ✅");
      return;
    }catch(err){ console.warn(err); }
  }
  const ok = downloadCSV([...infoRows, [], ...txRows], base + ".csv");
  toast(ok ? c.name + " এর ফাইল (CSV) ডাউনলোড ✅" : "ডাউনলোড ব্যর্থ");
}

$("excelOneBtn").onclick = () => { if(activeCustomerId) exportOneCustomerExcel(activeCustomerId); };

$("excelAllBtn").onclick = () => {
  const custRows = [["নাম", "মোবাইল", "ঠিকানা", "মোট বান", "মোট টিন", "মোট নিয়েছে (৳)", "মোট জমা (৳)", "ব্যালেন্স (৳)", "অবস্থা"]];
  customers.forEach(c => {
    let ban = 0, pcs = 0, taken = 0, paid = 0;
    (c.transactions || []).forEach(t => {
      if(t.type === "due"){
        ban += Number(t.banQty || 0);
        pcs += Number(t.pcsQty || 0);
        taken += Number(t.amount || 0);
      }
      if(t.type === "received") paid += Number(t.amount || 0);
    });
    const bal = getBalance(c);
    custRows.push([c.name, c.phone || "", c.address || "", ban, pcs, taken, paid, bal, bal > 0 ? "বাকি" : "OUT"]);
  });
  const txRows = [["কাস্টমার", "ধরন", "কী টিন", "বান", "টিন/পিস", "রেট", "মোট টাকা", "নোট", "তারিখ"]];
  customers.forEach(c => {
    (c.transactions || []).forEach(t => {
      txRows.push([c.name, TX_LABELS[t.type] || t.type, t.tinType || "", t.banQty || 0, t.pcsQty || 0, t.rate || 0, t.amount || 0, t.note || "", dateStr(t.date)]);
    });
  });
  const base = "শরীফ-ট্রেডার্স-সব-হিসাব-" + new Date().toISOString().slice(0,10);
  if(window.XLSX){
    try{
      const wb = XLSX.utils.book_new();
      const s1 = XLSX.utils.aoa_to_sheet(custRows);
      s1["!cols"] = [{ wch: 22 }, { wch: 16 }, { wch: 24 }, { wch: 10 }, { wch: 10 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, s1, "কাস্টমার");
      const s2 = XLSX.utils.aoa_to_sheet(txRows);
      s2["!cols"] = [{ wch: 22 }, { wch: 26 }, { wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 22 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, s2, "সব লেনদেন");
      XLSX.writeFile(wb, base + ".xlsx");
      toast("সব কাস্টমারের Excel ডাউনলোড ✅");
      return;
    }catch(err){ console.warn(err); }
  }
  const ok = downloadCSV([...custRows, [], ...txRows], base + ".csv");
  toast(ok ? "সব কাস্টমারের CSV ডাউনলোড ✅" : "ডাউনলোড ব্যর্থ");
};

/* ================= ব্যাকআপ / রিস্টোর ================= */
$("backupBtn").onclick = () => {
  const data = {
    app: "Sharif Traders Tin Shop",
    version: 3,
    exportedAt: new Date().toISOString(),
    customers, profits, stock
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  forceDownload(blob, "sharif-traders-backup-" + new Date().toISOString().slice(0,10) + ".json");
  toast("ব্যাকআপ ডাউনলোড হয়েছে ✅");
};
$("restoreBtn").onclick = () => $("restoreFile").click();
$("restoreFile").onchange = e => {
  const f = e.target.files[0];
  if(!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    try{
      const parsed = JSON.parse(reader.result);
      const arr = Array.isArray(parsed) ? parsed : parsed.customers;
      if(!Array.isArray(arr)) throw new Error();
      if(!confirm("বর্তমান সব হিসাব মুছে ব্যাকআপ বসাবেন?")) return;
      customers = arr.map(c => ({
        ...c,
        id: c.id || uid(),
        transactions: Array.isArray(c.transactions) ? c.transactions : []
      }));
      if(Array.isArray(parsed.profits)){
        profits = parsed.profits;
        saveProfits();
      }
      if(Array.isArray(parsed.stock)){
        stock = parsed.stock;
        saveStock();
      }
      saveCustomers();
      toast("ব্যাকআপ রিস্টোর হয়েছে ✅");
    }catch(err){
      toast("❌ ভুল JSON ফাইল");
    }
    e.target.value = "";
  };
  reader.readAsText(f);
};

/* ================= রিমাইন্ডার ================= */
$("reminderBtn").onclick = async () => {
  if(!("Notification" in window)){ toast("এই ব্রাউজারে নোটিফিকেশন নেই"); return; }
  const perm = await Notification.requestPermission();
  if(perm !== "granted"){ toast("নোটিফিকেশন অনুমতি দেওয়া হয়নি"); return; }
  const dueList = customers.filter(c => getBalance(c) > 0);
  const total = dueList.reduce((s, c) => s + getBalance(c), 0);
  new Notification("শরীফ ট্রেডার্স — বাকি রিমাইন্ডার", {
    body: `${dueList.length} জনের কাছে মোট ${money(total)} বাকি আছে।`
  });
  toast("রিমাইন্ডার পাঠানো হয়েছে");
};

/* ================= ফিল্টার / সার্চ / সর্ট ================= */
document.querySelectorAll(".filter-btn").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    currentFilter = btn.dataset.filter;
    renderCustomerList();
  };
});
$("searchInput").oninput = renderCustomerList;
$("sortSelect").onchange = e => {
  currentSort = e.target.value;
  renderCustomerList();
};

/* ================= স্টক ================= */
$("addStockBtn").onclick = () => openStockModal();
function openStockModal(id){
  if(id){
    const s = stock.find(x => x.id === id);
    if(!s) return;
    editingStockId = id;
    $("stockHeading").textContent = "স্টক এডিট";
    $("sName").value = s.name || "";
    $("sUnit").value = s.unit || "টিন/পিস";
    $("sQty").value = s.qty || 0;
    $("sBuy").value = s.buyPrice || "";
    $("sSell").value = s.sellPrice || "";
  } else {
    editingStockId = null;
    $("stockHeading").textContent = "নতুন টিন যোগ";
    $("sName").value = "";
    $("sUnit").value = "টিন/পিস";
    $("sQty").value = "";
    $("sBuy").value = "";
    $("sSell").value = "";
  }
  $("stockModal").showModal();
}
$("cancelStock").onclick = () => $("stockModal").close();
$("stockForm").onsubmit = e => {
  e.preventDefault();
  const name = $("sName").value.trim();
  if(!name) return;
  const data = {
    name,
    unit: $("sUnit").value,
    qty: Number($("sQty").value || 0),
    buyPrice: Number($("sBuy").value || 0),
    sellPrice: Number($("sSell").value || 0)
  };
  if(editingStockId){
    const s = stock.find(x => x.id === editingStockId);
    if(s) Object.assign(s, data);
    toast("স্টক আপডেট হয়েছে ✅");
  } else {
    stock.unshift({ id: uid(), ...data });
    toast("নতুন টিন যোগ হয়েছে ✅");
  }
  $("stockModal").close();
  saveStock();
};

function adjustStockQty(id, delta){
  const s = stock.find(x => x.id === id);
  if(!s) return;
  s.qty = Number(s.qty || 0) + delta;
  saveStock();
  toast(s.name + " → " + numBn(s.qty) + " " + s.unit);
}

function deleteStock(id){
  const s = stock.find(x => x.id === id);
  if(!s) return;
  if(!confirm(`"${s.name}" স্টক থেকে মুছে ফেলবেন?`)) return;
  stock = stock.filter(x => x.id !== id);
  saveStock();
  toast("মুছে ফেলা হয়েছে");
}

function renderStock(){
  const totalValue = stock.reduce((s, x) => s + Number(x.qty || 0) * Number(x.buyPrice || 0), 0);
  const lowCount = stock.filter(x => Number(x.qty || 0) < 10).length;
  const totalQty = stock.reduce((s, x) => s + Number(x.qty || 0), 0);
  $("stockCount").textContent = numBn(stock.length);
  $("stockValue").textContent = money(totalValue);
  $("stockLow").textContent = numBn(lowCount);
  $("stockQty").textContent = numBn(totalQty);

  $("stockList").innerHTML = stock.length ? stock.map(s => {
    const qty = Number(s.qty || 0);
    const low = qty < 10;
    return `
      <div class="stock-card ${low ? "low" : ""}">
        <div class="stock-top">
          <div><b>${safe(s.name)}</b> ${low ? '<span class="badge due">স্টক কম</span>' : ''}</div>
          <div class="stock-qty ${low ? "text-red" : "text-green"}">${numBn(qty)} ${safe(s.unit)}</div>
        </div>
        <div class="stock-prices">
          <span>কেনা: <b>${money(s.buyPrice)}</b></span>
          <span>বিক্রি: <b>${money(s.sellPrice)}</b></span>
          <span>মূল্য: <b>${money(qty * s.buyPrice)}</b></span>
        </div>
        <div class="c-actions">
          <button class="btn-gray" onclick="adjustStockQty('${s.id}', -1)">− ১</button>
          <button class="btn-gray" onclick="adjustStockQty('${s.id}', 1)">+ ১</button>
          <button class="btn-primary" onclick="adjustStockQty('${s.id}', 10)">+ ১০</button>
          <button class="btn-gray" onclick="openStockModal('${s.id}')">✏️ এডিট</button>
          <button class="btn-danger" onclick="deleteStock('${s.id}')">🗑️</button>
        </div>
      </div>
    `;
  }).join("") : `<p class="muted" style="padding:20px;text-align:center">এখনো কোনো টিন যোগ করা হয়নি। উপরে <b>+ নতুন টিন</b> চাপুন।</p>`;
}

/* ================= ক্যালকুলেটর ================= */
function calcPress(v){
  const disp = $("calcDisplay");
  if(v === "C"){ calcExpr = ""; lastResult = null; disp.textContent = "0"; return; }
  if(v === "⌫"){ calcExpr = calcExpr.slice(0, -1); lastResult = null; disp.textContent = calcExpr || "0"; return; }
  if(v === "="){
    try{
      const clean = calcExpr.replace(/×/g, "*").replace(/÷/g, "/");
      if(!/^[0-9+\-*/.() ]+$/.test(clean)) throw new Error();
      const r = Function('"use strict";return(' + clean + ')')();
      if(!isFinite(r)) throw new Error();
      const res = Math.round(r * 1e8) / 1e8;
      calcExpr = String(res);
      lastResult = String(res);
      disp.textContent = res.toLocaleString("bn-BD");
    }catch(err){
      disp.textContent = "Error";
      calcExpr = "";
      lastResult = null;
    }
    return;
  }
  if(lastResult !== null){
    if(/[0-9.]/.test(v)) calcExpr = v;
    else calcExpr = lastResult + v;
    lastResult = null;
  } else {
    calcExpr += v;
  }
  disp.textContent = calcExpr;
}

/* ================= লাভ ================= */
$("addProfitBtn").onclick = () => {
  const desc = $("pDesc").value.trim();
  const buy = Number($("pBuy").value || 0);
  const sell = Number($("pSell").value || 0);
  if(buy === 0 && sell === 0){ toast("কেনা বা বিক্রির দাম দিন"); return; }
  profits.unshift({
    id: uid(),
    desc: desc || "টিন বিক্রয়",
    buy, sell, profit: sell - buy,
    date: new Date().toISOString()
  });
  saveProfits();
  $("pDesc").value = "";
  $("pBuy").value = "";
  $("pSell").value = "";
  toast("লাভের এন্ট্রি সেভ হয়েছে ✅");
};
$("clearProfitInput").onclick = () => {
  $("pDesc").value = "";
  $("pBuy").value = "";
  $("pSell").value = "";
  $("pDesc").focus();
};
$("clearAllProfitBtn").onclick = () => {
  if(!profits.length) return;
  if(confirm("সব লাভের এন্ট্রি মুছে ফেলবেন?")){
    profits = [];
    saveProfits();
    toast("সব মুছে ফেলা হয়েছে");
  }
};

function renderProfit(){
  const totalBuy = profits.reduce((s, e) => s + Number(e.buy || 0), 0);
  const totalSell = profits.reduce((s, e) => s + Number(e.sell || 0), 0);
  const totalProfit = totalSell - totalBuy;
  $("pTotalBuy").textContent = money(totalBuy);
  $("pTotalSell").textContent = money(totalSell);
  $("pTotalProfit").textContent = money(totalProfit);
  $("pTotalProfit").style.color = totalProfit >= 0 ? "var(--green)" : "var(--red)";
  $("pCount").textContent = numBn(profits.length);
  $("profitList").innerHTML = profits.length ? profits.map(e => `
    <div class="profit-item">
      <div>
        <b>${safe(e.desc)}</b>
        <div class="muted">কেনা ${money(e.buy)} · বিক্রি ${money(e.sell)} · ${dateStr(e.date)}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="profit-amt ${e.profit < 0 ? "loss" : ""}">${e.profit >= 0 ? "+" : ""}${money(e.profit)}</span>
        <button class="btn-danger" style="padding:6px 10px" onclick="deleteProfit('${e.id}')">✕</button>
      </div>
    </div>
  `).join("") : `<p class="muted" style="padding:20px;text-align:center">এখনো কোনো এন্ট্রি নেই</p>`;
}
function deleteProfit(id){
  profits = profits.filter(e => e.id !== id);
  saveProfits();
}

/* ================= ট্যাব সুইচ ================= */
document.querySelectorAll(".tab").forEach(tab => {
  tab.onclick = () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    const target = tab.dataset.tab;
    $("tab-accounts").classList.toggle("hidden", target !== "accounts");
    $("tab-calc").classList.toggle("hidden", target !== "calc");
    $("tab-profit").classList.toggle("hidden", target !== "profit");
    $("tab-stock").classList.toggle("hidden", target !== "stock");
  };
});

/* ================= ডার্ক মোড ================= */
function applyDark(on){
  document.body.classList.toggle("dark", on);
  $("darkBtn").textContent = on ? "☀️" : "🌙";
  localStorage.setItem(DARK_KEY, on ? "1" : "0");
}
$("darkBtn").onclick = () => {
  applyDark(!document.body.classList.contains("dark"));
};

/* ================= শুরু ================= */
$("today").textContent = new Date().toLocaleDateString("bn-BD", { dateStyle: "full" });

try{ customers = JSON.parse(localStorage.getItem(C_KEY) || "[]"); }catch(e){ customers = []; }
try{ profits = JSON.parse(localStorage.getItem(P_KEY) || "[]"); }catch(e){ profits = []; }
try{ stock = JSON.parse(localStorage.getItem(S_KEY) || "[]"); }catch(e){ stock = []; }

if(localStorage.getItem(DARK_KEY) === "1") applyDark(true);

renderAll();
renderProfit();
renderStock();
