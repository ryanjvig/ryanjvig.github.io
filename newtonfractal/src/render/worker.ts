import { createTileHandler } from './tile'
import type { TileFailure, TileReply, TileRequest } from './tile'

interface WorkerScope {
  onmessage: ((event: MessageEvent<TileRequest>) => void) | null
  postMessage: (message: TileReply | TileFailure, transfer?: Transferable[]) => void
}

/** Runs this script as a render worker. */
export function startWorker (scope: WorkerScope): void {
  const compute = createTileHandler()
  scope.onmessage = ({ data }) => {
    try {
      const reply = compute(data)
      scope.postMessage(reply, [reply.index.buffer, reply.iterations.buffer, reply.fraction.buffer])
    } catch (error) {
      scope.postMessage({ error: error instanceof Error ? error.message : String(error) })
    }
  }
}
