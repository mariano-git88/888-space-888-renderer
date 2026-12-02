import { randomUUID } from 'node:crypto';
import { diagnostic, outcome } from './provider-diagnostics.mjs';

const tasks = new Set(['research_sources', 'owned_account', 'scope_read', 'hashtags']);
const columns = 'run_id, task, started_at, finished_at, status, outcome';

// Private operational receipts for read-only research tasks. This is deliberately
// separate from the canonical Instagram communication ledger and its counters.
export function createExecutionHealth({ pool, logger = message => console.log(message), uuid = randomUUID }) {
  let initializing;
  const active = new Set();
  async function initialize() {
    if (!initializing) initializing = (async () => {
      await pool.query(`CREATE TABLE IF NOT EXISTS gaetano_execution_runs (
        run_id UUID PRIMARY KEY,
        task TEXT NOT NULL CHECK (task IN ('research_sources','owned_account','scope_read','hashtags')),
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        finished_at TIMESTAMPTZ,
        status TEXT NOT NULL CHECK (status IN ('running','succeeded','partial','failed','skipped','blocked','busy')),
        outcome JSONB NOT NULL DEFAULT '{}'::jsonb
      )`);
      await pool.query('CREATE INDEX IF NOT EXISTS gaetano_execution_runs_started ON gaetano_execution_runs (started_at DESC)');
    })().catch(error => { initializing = undefined; throw error; });
    return initializing;
  }
  async function run(task, work) {
    if (!tasks.has(task) || typeof work !== 'function') throw Error('execution_task_invalid');
    if (active.has(task)) return outcome('busy');
    active.add(task);
    const runId = uuid();
    try {
      await initialize();
      await pool.query("INSERT INTO gaetano_execution_runs(run_id,task,status) VALUES($1,$2,'running')", [runId, task]);
    } catch {
      active.delete(task);
      logger('gaetano_execution_history_unavailable stage=start');
      return outcome('blocked', { diagnostics: [{ category: 'storage_unavailable' }] });
    }
    let result;
    try {
      const reported = await work();
      // A callback that swallowed an error or returned no receipt is not success.
      result = reported && typeof reported === 'object' && reported.status
        ? outcome(reported.status, reported)
        : outcome('failed', { diagnostics: [{ category: 'internal_failure' }] });
    } catch (error) { result = outcome('failed', { diagnostics: [diagnostic(error)] }); }
    try {
      const saved = await pool.query("UPDATE gaetano_execution_runs SET finished_at=NOW(),status=$2,outcome=$3::jsonb WHERE run_id=$1 AND status='running'", [runId, result.status, JSON.stringify(result)]);
      if (saved.rowCount !== undefined && saved.rowCount !== 1) throw Error('execution_receipt_not_saved');
      logger('gaetano_execution_finished task=' + task + ' status=' + result.status + ' diagnostics=' + JSON.stringify(result.diagnostics));
    } catch {
      logger('gaetano_execution_history_unavailable stage=finish');
      return outcome('blocked', { diagnostics: [{ category: 'storage_unavailable' }] });
    } finally { active.delete(task); }
    // Retention failure does not erase or invalidate a confirmed finish receipt.
    try { await pool.query("DELETE FROM gaetano_execution_runs WHERE started_at < NOW() - INTERVAL '30 days' AND status <> 'running'"); }
    catch { logger('gaetano_execution_history_cleanup_unavailable'); }
    return result;
  }
  async function read(limit = 20) {
    await initialize();
    const bound = Number.isInteger(limit) ? Math.max(1, Math.min(50, limit)) : 20;
    const result = await pool.query(`SELECT ${columns} FROM gaetano_execution_runs ORDER BY started_at DESC LIMIT $1`, [bound]);
    return {
      scope: 'read_only_research_execution',
      communicationLedger: false,
      runs: result.rows.map(row => ({
        runId: row.run_id, task: row.task, startedAt: row.started_at,
        finishedAt: row.finished_at, status: row.status,
        outcome: row.status === 'running' ? null : outcome(row.outcome?.status, row.outcome || {}),
      })),
    };
  }
  return { run, read };
}
