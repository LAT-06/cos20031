<template>
  <div class="analytics-page">
    <h1>Analytics — Predict Next Score</h1>

    <section class="card">
      <h3>Upload Extracted CSV</h3>
      <p class="muted">CSV must include a <code>Score</code> column.</p>
      <input type="file" accept="text/csv" @change="onFileChange" />
      <div style="margin-top:8px">
        <label>Arrows per round:</label>
        <input type="number" v-model.number="arrowsPerRound" min="1" style="width:80px" />
        <button class="btn" @click="submitFile" :disabled="!file">Predict</button>
      </div>
    </section>

    <section v-if="loading" class="card">Loading...</section>

    <section v-if="result" class="card">
      <h3>Prediction</h3>
      <p><strong>Predicted arrow score:</strong> {{ result.predicted_arrow_score }}</p>
      <p><strong>Predicted round total:</strong> {{ result.predicted_round_total }}</p>

      <h4>Frequency table</h4>
      <table class="table">
        <thead>
          <tr><th>Score</th><th>Count</th></tr>
        </thead>
        <tbody>
          <tr v-for="(count, score) in result.frequency_table" :key="score">
            <td>{{ score }}</td>
            <td>{{ count }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="error" class="card" style="color:var(--danger)">
      <strong>Error:</strong> {{ error }}
    </section>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import api from '@/services/api';

const file = ref(null);
const arrowsPerRound = ref(18);
const loading = ref(false);
const result = ref(null);
const error = ref(null);

function onFileChange(e) {
  error.value = null;
  result.value = null;
  const f = e.target.files?.[0];
  file.value = f || null;
}

function parseCsvTextSimple(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split(',').map(h => h.trim());
  const rows = lines.slice(1).map(line => line.split(',').map(c => c.trim()));
  const objs = rows.map(r => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = r[i]; });
    return obj;
  });
  return objs;
}

async function submitFile() {
  if (!file.value) return;
  loading.value = true;
  error.value = null;
  result.value = null;

  try {
    const text = await file.value.text();
    const arrows = parseCsvTextSimple(text);
    // validate presence of Score column
    const hasScore = arrows.length > 0 && Object.keys(arrows[0]).some(k => k.toLowerCase() === 'score');
    if (!hasScore) {
      error.value = 'CSV is missing a Score column';
      return;
    }

    const payload = { arrows, arrowsPerRound: arrowsPerRound.value };
    const resp = await api.post('/analytics/predict', payload);
    result.value = resp.data;
  } catch (err) {
    console.error(err);
    error.value = err.message || 'Request failed';
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.analytics-page {
  max-width: 900px;
  margin: 32px auto; /* center horizontally and give top spacing */
  padding: 8px;
}
.card { padding: 12px; border: 1px solid var(--muted); margin: 12px auto; box-shadow: 0 1px 3px rgba(0,0,0,0.04) }
.muted { color: var(--muted-text) }
.table { width:100%; border-collapse: collapse }
.table th, .table td { padding:6px 8px; border:1px solid var(--muted) }

/* center controls inside the upload card */
.card input[type="file"] { display: block; margin-top: 8px }
.card .btn { margin-left: 8px }

@media (max-width: 640px) {
  .analytics-page { padding: 12px; margin: 16px; }
}
</style>
