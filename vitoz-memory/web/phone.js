document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'dark';
const code = document.getElementById('code');
const wrong = document.getElementById('wrong');
code.focus();
code.addEventListener('input', () => { const d = code.value.replace(/\D/g, '').slice(0, 6); code.value = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d; wrong.textContent = ''; });
document.getElementById('door').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await fetch('/api/phone/in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.value }) });
    if (r.ok) return location.replace('/');
    wrong.textContent = (await r.json()).error;
  } catch { wrong.textContent = 'Your PC does not answer. Is it on?'; }
  code.select();
});
