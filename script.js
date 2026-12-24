const WA_NUMBER = '6282260069725';

const items = [
  { name: 'Tenda 2–3 orang', price: 30000 },
  { name: 'Tenda 3–4 orang', price: 45000 },
  { name: 'Tenda 4–5 orang', price: 50000 },
  { name: 'Carry ukuran 40 L', price: 15000 },
  { name: 'Carry ukuran 60 L', price: 25000 },
  { name: 'Kompor', price: 10000 },
  { name: 'Kursi', price: 10000 },
  { name: 'Meja', price: 10000 },
  { name: 'Alat masak', price: 10000 }
];

const rupiah = (value) => 'Rp ' + value.toLocaleString('id-ID');
const waUrl = (message) => `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(message)}`;

document.querySelectorAll('.wa-order').forEach((link) => {
  link.href = waUrl(link.dataset.message);
});

const menuToggle = document.getElementById('menuToggle');
const nav = document.getElementById('nav');
menuToggle.addEventListener('click', () => {
  const open = nav.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', String(open));
});
nav.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    nav.classList.remove('open');
    menuToggle.setAttribute('aria-expanded', 'false');
  });
});

const calcItems = document.getElementById('calcItems');
const calcTotal = document.getElementById('calcTotal');
const calcSummary = document.getElementById('calcSummary');
const calcOrder = document.getElementById('calcOrder');
const quantities = items.map(() => 0);

items.forEach((item, index) => {
  const row = document.createElement('div');
  row.className = 'calc-row';
  row.innerHTML = `
    <div class="calc-row-label">
      <h4>${item.name}</h4>
      <span>${rupiah(item.price)} / unit</span>
    </div>
    <div class="stepper">
      <button type="button" class="minus" aria-label="Kurangi ${item.name}">−</button>
      <span class="qty">0</span>
      <button type="button" class="plus" aria-label="Tambah ${item.name}">+</button>
    </div>
  `;
  row.querySelector('.minus').addEventListener('click', () => {
    quantities[index] = Math.max(0, quantities[index] - 1);
    updateCalculator();
  });
  row.querySelector('.plus').addEventListener('click', () => {
    quantities[index] = Math.min(99, quantities[index] + 1);
    updateCalculator();
  });
  calcItems.appendChild(row);
});

function updateCalculator() {
  let total = 0;
  let count = 0;
  const lines = [];

  items.forEach((item, index) => {
    const qty = quantities[index];
    calcItems.children[index].querySelector('.qty').textContent = qty;
    if (qty > 0) {
      const subtotal = qty * item.price;
      total += subtotal;
      count += qty;
      lines.push(`- ${qty}x ${item.name} (${rupiah(subtotal)})`);
    }
  });

  calcTotal.textContent = rupiah(total);
  calcSummary.textContent = count === 0
    ? 'Belum ada item dipilih'
    : `${count} item dipilih • estimasi belum termasuk durasi sewa`;
  calcOrder.dataset.lines = lines.join('\n');
  calcOrder.dataset.total = String(total);
}

calcOrder.addEventListener('click', () => {
  if (Number(calcOrder.dataset.total || 0) === 0) {
    alert('Pilih minimal satu perlengkapan terlebih dahulu.');
    return;
  }
  const message = `Halo Kolono Camp Adventure! Saya ingin menyewa perlengkapan berikut:\n${calcOrder.dataset.lines}\n\nTotal estimasi: ${rupiah(Number(calcOrder.dataset.total))}\nMohon info ketersediaan dan jadwal pengambilan ya.`;
  window.open(waUrl(message), '_blank', 'noopener');
});

document.getElementById('year').textContent = new Date().getFullYear();
updateCalculator();
