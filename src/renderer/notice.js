const api = window.shellApi;
const el = document.querySelector('#notice');
api.on('notice:show', ({ icon, title, text }) => {
  el.querySelector('.i').innerHTML = ICONS[icon] || ICONS.alert;
  el.classList.toggle('good', icon === 'updated');
  el.querySelector('.t').textContent = title;
  el.querySelector('.s').textContent = text;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('shown')));
});
api.on('notice:hide', () => el.classList.remove('shown'));
