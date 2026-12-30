import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SetRepositoryPort } from '../../../application/ports/set-repository.port.js';
import { loadTestStatisticsSource } from '../../../application/use-cases/load-test-statistics-source.use-case.js';
import { buildAdoBaseUrl } from '../../../shared/azure-devops/azure-rest-client.js';
import type { AdoRuntime } from '../../composition/runtime.js';
import { errorPayload, loadWithCurrentStructure, sharedReadFrom, writeJson } from './route-helpers.js';

const STATISTICS_PATH = /^\/phase2\/sets\/([^/]+)\/statistics$/;

/** `GET /phase2/sets/:id/statistics` — raw statistics source for the set's plan and root suite. */
export function registerTestStatisticsRoute(ado: AdoRuntime, sets: SetRepositoryPort) {
  return async (method: string, pathname: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const match = STATISTICS_PATH.exec(pathname);
    if (!match) return false;
    if (method !== 'GET') {
      writeJson(res, 405, { message: 'Methode nicht erlaubt.' });
      return true;
    }
    const controller = new AbortController();
    const closed = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', closed);
    try {
      const set = await sets.getById(decodeURIComponent(match[1]));
      if (!set) {
        writeJson(res, 404, { code: 'SET_NOT_FOUND', message: 'Set nicht gefunden.' });
        return true;
      }
      const { snapshotServices } = ado;
      if (!snapshotServices) throw new Error('Statistik ist in dieser Laufzeit nicht verfügbar.');
      // Capture one immutable context so a concurrent set switch cannot retarget this read.
      const fallback = await ado.resolveContext();
      const context = Object.freeze({ organization: set.organization ?? fallback.organization, project: set.project ?? fallback.project });
      const sharedRead = sharedReadFrom(new URL(req.url ?? '/', 'http://localhost').searchParams);
      const source = await loadWithCurrentStructure(() => snapshotServices(context, controller.signal, undefined, sharedRead),
        services => loadTestStatisticsSource(set, { ...services, signal: controller.signal }), controller.signal);
      controller.signal.throwIfAborted();
      res.setHeader('cache-control', 'no-store');
      writeJson(res, 200, { ...source, contextIdentity: buildAdoBaseUrl(context).toLowerCase() });
    } catch (error) {
      if (!controller.signal.aborted) writeJson(res, 500, errorPayload(error, 'STATISTICS_READ_FAILED'));
    } finally {
      res.removeListener?.('close', closed);
    }
    return true;
  };
}
