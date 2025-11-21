const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');

// Helper: parse a simple CSV (comma-separated, no advanced quoting)
function parseCsvSimple(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = lines[0].split(',').map(h => h.trim());
  const rows = lines.slice(1).map(line => line.split(',').map(c => c.trim()));
  return { headers, rows };
}

// JavaScript-side predictor: reads CSV file, computes frequency of 'Score', returns prediction
async function predictFromCsvPath(arrowCsvPath, arrowsPerRound = 18) {
  const data = await fsp.readFile(arrowCsvPath, 'utf8');
  const { headers, rows } = parseCsvSimple(data);
  const scoreIdx = headers.findIndex(h => h.toLowerCase() === 'score');
  if (scoreIdx === -1) {
    const available = headers.join(',');
    const err = new Error("CSV missing 'Score' column. Available columns: " + available);
    err.status = 400;
    throw err;
  }

  const freqMap = new Map();
  for (const row of rows) {
    if (scoreIdx >= row.length) continue;
    const raw = row[scoreIdx];
    if (raw === '' || raw == null) continue;
    const key = raw;
    freqMap.set(key, (freqMap.get(key) || 0) + 1);
  }

  // build frequency object and pick mode
  const frequency_table = {};
  for (const [k, v] of freqMap.entries()) frequency_table[k] = v;

  if (freqMap.size === 0) {
    return {
      predicted_arrow_score: 0,
      predicted_round_total: 0,
      frequency_table
    };
  }

  let maxCount = 0;
  for (const v of freqMap.values()) if (v > maxCount) maxCount = v;
  const modes = Array.from(freqMap.entries()).filter(([k, v]) => v === maxCount).map(([k]) => k);

  // prefer numeric mode if possible, choose highest numeric among ties
  let predicted_arrow_score = modes[0];
  try {
    const numericModes = modes.map(m => parseFloat(m)).filter(n => !Number.isNaN(n));
    if (numericModes.length > 0) predicted_arrow_score = Math.max(...numericModes);
    else predicted_arrow_score = modes.sort().reverse()[0];
  } catch (e) {
    predicted_arrow_score = modes[0];
  }

  const numericArrow = parseFloat(predicted_arrow_score);
  const predicted_round_total = (Number.isFinite(numericArrow) ? numericArrow : 0) * Number(arrowsPerRound);

  return {
    predicted_arrow_score: Number.isFinite(numericArrow) ? numericArrow : predicted_arrow_score,
    predicted_round_total,
    frequency_table
  };
}

// Run visualization Python script and write PNG to outPath
async function visualizeWithPython(arrowCsv, scoreCsv, arrowsPerRound, outPath) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.resolve(__dirname, '../../analytics/archery_analysis.py');
    const pythonCmd = process.env.PYTHON || 'python';
    const args = [scriptPath, '--mode', 'visualize', '--arrow-csv', arrowCsv, '--score-csv', scoreCsv, '--arrows-per-round', String(arrowsPerRound), '--out', outPath];
    const proc = spawn(pythonCmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error('python script failed: ' + stderr));
      // ensure outPath exists
      fsp.stat(outPath).then(() => resolve(outPath)).catch((err) => reject(err));
    });
  });
}

// Runs the Python analytics script to produce a prediction (kept as fallback)
async function predictWithPython(arrowCsv, arrowsPerRound) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.resolve(__dirname, '../../analytics/archery_analysis.py');
    const pythonCmd = process.env.PYTHON || 'python';
    const args = [scriptPath, '--mode', 'predict', '--arrow-csv', arrowCsv, '--arrows-per-round', String(arrowsPerRound)];
    const proc = spawn(pythonCmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    proc.stderr.on('data', (data) => { stderr += data.toString(); });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error('python script failed: ' + stderr));
      try {
        resolve(JSON.parse(stdout));
      } catch (err) {
        reject(new Error('invalid json from script'));
      }
    });
  });
}

// Controller: by default use JS predictor. If query param 'usePython' is '1' or 'true', use Python fallback.
// Query params:
//  - arrowCsv: path to arrow CSV file (required)
//  - arrowsPerRound: optional integer (default 18)
//  - usePython: optional flag to force Python script
exports.predict = async (req, res, next) => {
  const arrowCsv = req.query.arrowCsv;
  const arrowsPerRound = req.query.arrowsPerRound || '18';
  const usePython = String(req.query.usePython || '').toLowerCase();

  if (!arrowCsv) {
    return res.status(400).json({ error: "query parameter 'arrowCsv' is required (path to CSV)" });
  }

  try {
    if (usePython === '1' || usePython === 'true') {
      const result = await predictWithPython(arrowCsv, arrowsPerRound);
      return res.json(result);
    }

    const result = await predictFromCsvPath(arrowCsv, Number(arrowsPerRound));
    return res.json(result);
  } catch (err) {
    if (err && err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
};

// Predict from JSON body. Expects { arrows: [ { Score: ... }, ... ], arrowsPerRound: 18 }
exports.predictPost = async (req, res, next) => {
  const arrows = req.body?.arrows;
  const arrowsPerRound = req.body?.arrowsPerRound ?? req.query?.arrowsPerRound ?? 18;

  if (!Array.isArray(arrows)) {
    return res.status(400).json({ error: "Request body must include 'arrows' array" });
  }

  try {
    // compute frequency
    const freqMap = new Map();
    for (const a of arrows) {
      const raw = a?.Score ?? a?.score;
      if (raw === undefined || raw === null || raw === '') continue;
      const key = String(raw);
      freqMap.set(key, (freqMap.get(key) || 0) + 1);
    }

    const frequency_table = {};
    for (const [k, v] of freqMap.entries()) frequency_table[k] = v;

    if (freqMap.size === 0) {
      return res.json({ predicted_arrow_score: 0, predicted_round_total: 0, frequency_table });
    }

    let maxCount = 0;
    for (const v of freqMap.values()) if (v > maxCount) maxCount = v;
    const modes = Array.from(freqMap.entries()).filter(([k, v]) => v === maxCount).map(([k]) => k);

    let predicted_arrow_score = modes[0];
    try {
      const numericModes = modes.map(m => parseFloat(m)).filter(n => !Number.isNaN(n));
      if (numericModes.length > 0) predicted_arrow_score = Math.max(...numericModes);
      else predicted_arrow_score = modes.sort().reverse()[0];
    } catch (e) {
      predicted_arrow_score = modes[0];
    }

    const numericArrow = parseFloat(predicted_arrow_score);
    const predicted_round_total = (Number.isFinite(numericArrow) ? numericArrow : 0) * Number(arrowsPerRound);

    return res.json({
      predicted_arrow_score: Number.isFinite(numericArrow) ? numericArrow : predicted_arrow_score,
      predicted_round_total,
      frequency_table,
    });
  } catch (err) {
    next(err);
  }
};

// Controller to generate visualization PNG and stream it to the client.
// Query params or body can supply 'arrowCsv' and 'scoreCsv' (paths accessible to server).
exports.visualize = async (req, res, next) => {
  try {
    const arrowCsv = req.query.arrowCsv || req.body?.arrowCsv;
    const scoreCsv = req.query.scoreCsv || req.body?.scoreCsv;
    const arrowsPerRound = req.query.arrowsPerRound || req.body?.arrowsPerRound || 18;

    if (!arrowCsv || !scoreCsv) {
      return res.status(400).json({ error: "arrowCsv and scoreCsv are required (server file paths)" });
    }

    const outPath = path.join(os.tmpdir(), `archery_vis_${Date.now()}.png`);
    await visualizeWithPython(arrowCsv, scoreCsv, arrowsPerRound, outPath);

    // stream file and remove afterwards
    res.sendFile(outPath, (err) => {
      // remove temp file regardless
      fsp.unlink(outPath).catch(() => {});
      if (err) return next(err);
    });
  } catch (err) {
    next(err);
  }
};
