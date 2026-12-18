import type { EventsManager } from './EventsManager.js';

export class NoopEventsManager implements EventsManager {
    async pushCrawlEvent(): Promise<void> {}

    async pushClassificationEvent(): Promise<void> {}

    async pushExtractionEvent(): Promise<void> {}

    async flush(): Promise<void> {}

    async close(): Promise<void> {}
}
