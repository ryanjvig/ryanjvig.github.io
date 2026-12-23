import { startApp } from './app/main'
import { startWorker } from './render/worker'

if (typeof document === 'undefined') {
  startWorker(self as unknown as Parameters<typeof startWorker>[0])
} else {
  startApp(import.meta.url)
}
