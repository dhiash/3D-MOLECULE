const $ = (selector) => document.querySelector(selector);
const form = $('#molecule-form');
const queryInput = $('#query');
const runButton = $('#run-button');
const notice = $('#notice');
const viewerNode = $('#viewer');
let latestRequest = null;
let latestResult = null;
let viewer = null;
let chart = null;
let currentView = 'optimized';

const apiBase = (window.MOLECULAR_API_BASE || '').replace(/\/$/, '');
const endpoint = (path) => `${apiBase}${path}`;

function setNotice(message, type = '') {
  notice.textContent = message;
  notice.className = `notice${type ? ` ${type}` : ''}`;
}

function requestBody() {
  return {
    query: queryInput.value.trim(),
    force_field: $('#force-field').value,
    max_steps: Number($('#max-steps').value),
    tolerance: Number($('#tolerance').value),
  };
}

function showViewer(pdb) {
  if (!window.$3Dmol) throw new Error('The 3D viewer library did not load. Check your internet connection and try again.');
  viewerNode.innerHTML = '';
  viewer = $3Dmol.createViewer(viewerNode, { backgroundColor: '#111a2a', antialias: true });
  viewer.addModel(pdb, 'pdb');
  viewer.setStyle({}, { stick: { radius: 0.18 }, sphere: { scale: 0.27 } });
  viewer.zoomTo();
  viewer.render();
}

function renderChart(steps) {
  const canvas = $('#energy-chart');
  if (chart) chart.destroy();
  chart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: steps.map((step) => step.step),
      datasets: [{
        label: 'Energy (kcal/mol)', data: steps.map((step) => step.energy),
        borderColor: '#75e0bd', backgroundColor: 'rgba(117,224,189,.12)',
        borderWidth: 2, pointRadius: steps.length > 80 ? 0 : 2, pointHoverRadius: 4,
        fill: true, tension: 0.18,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { title: { display: true, text: 'Step', color: '#91a0b7' }, ticks: { color: '#91a0b7', maxTicksLimit: 9 }, grid: { color: 'rgba(145,160,183,.12)' } },
        y: { title: { display: true, text: 'kcal/mol', color: '#91a0b7' }, ticks: { color: '#91a0b7' }, grid: { color: 'rgba(145,160,183,.12)' } },
      },
    },
  });
}

function downloadFile(file) {
  const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderDownloads(files) {
  const list = $('#download-list');
  list.replaceChildren();
  for (const [format, file] of Object.entries(files)) {
    const button = document.createElement('button');
    button.className = 'file-download';
    button.type = 'button';
    button.innerHTML = `<span class="file-icon">${format.toUpperCase()}</span><span class="file-name"></span><span class="download-arrow">↓</span>`;
    button.querySelector('.file-name').textContent = file.filename;
    button.addEventListener('click', () => downloadFile(file));
    list.append(button);
  }
  $('#download-zip').disabled = false;
}

function displayResult(result) {
  latestResult = result;
  const { meta, optimization, viewer: structures, files } = result;
  $('#molecule-title').textContent = meta.name;
  $('#atom-count').textContent = `${meta.n_atoms} atoms · ${meta.n_bonds} bonds`;
  $('#energy-value').textContent = Number(optimization.e1).toFixed(4);
  $('#delta-value').textContent = Number(optimization.delta_e).toFixed(4);
  $('#rmsd-value').textContent = Number(optimization.rmsd).toFixed(4);
  $('#converged-value').textContent = optimization.converged ? 'Converged' : 'Stopped';
  $('#ff-value').textContent = optimization.ff_used;
  $('#report').textContent = files.out.content;
  showViewer(structures[currentView === 'initial' ? 'initial_pdb' : 'optimized_pdb']);
  renderChart(optimization.steps);
  renderDownloads(files);
  setNotice(`Optimization complete for ${meta.name}.`, 'success');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = requestBody();
  if (!body.query) return setNotice('Enter a preset, element, or SMILES string.', 'error');
  if (!(body.max_steps >= 1 && body.max_steps <= 5000) || !(body.tolerance > 0 && body.tolerance <= 0.01)) {
    return setNotice('Use 1–5000 steps and a tolerance greater than 0 and no more than 0.01.', 'error');
  }
  latestRequest = body;
  runButton.disabled = true;
  runButton.querySelector('span:first-child').textContent = 'Optimizing…';
  setNotice('Building the 3D structure and optimizing geometry…');
  try {
    const response = await fetch(endpoint('/api/optimize'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || `The molecular service returned HTTP ${response.status}.`);
    displayResult(data);
  } catch (error) {
    const message = error instanceof TypeError
      ? `Could not reach the molecular API at ${apiBase || window.location.origin}. Configure netlify-site/config.js with the API base URL (or run the FastAPI app locally).`
      : error.message;
    setNotice(message, 'error');
  } finally {
    runButton.disabled = false;
    runButton.querySelector('span:first-child').textContent = 'Run optimization';
  }
});

document.querySelectorAll('[data-preset]').forEach((button) => {
  button.addEventListener('click', () => { queryInput.value = button.dataset.preset; queryInput.focus(); });
});

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    currentView = button.dataset.view;
    document.querySelectorAll('[data-view]').forEach((item) => item.classList.toggle('active', item === button));
    if (latestResult) showViewer(latestResult.viewer[currentView === 'initial' ? 'initial_pdb' : 'optimized_pdb']);
  });
});

$('#download-zip').addEventListener('click', async () => {
  if (!latestRequest) return;
  const button = $('#download-zip');
  button.disabled = true;
  button.textContent = 'Preparing ZIP…';
  try {
    const response = await fetch(endpoint('/api/export/zip'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(latestRequest),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || `Could not create ZIP (HTTP ${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${latestResult.meta.name.replace(/[^\w-]+/g, '_')}_formats.zip`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    setNotice(error.message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Download all (.zip)';
  }
});
