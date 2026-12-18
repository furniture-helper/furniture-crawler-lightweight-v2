import { Kafka, type KafkaConfig, type Producer } from 'kafkajs';
import { BufferedEventsManager, EventCategory, type EventRecord, type EventStreamConfiguration } from './EventsManager.js';

export class KafkaEventsManager extends BufferedEventsManager {
    private readonly producer: Producer;
    private connectPromise: Promise<void> | undefined;
    private readonly topics: EventStreamConfiguration['topics'];

    constructor(configuration: EventStreamConfiguration, kafkaConfig: Omit<KafkaConfig, 'brokers'> = {}) {
        super(configuration);
        if (configuration.brokers.length === 0) {
            throw new TypeError('At least one Kafka broker is required');
        }
        for (const category of Object.values(EventCategory)) {
            if (!configuration.topics[category]?.trim()) {
                throw new TypeError(`A Kafka topic is required for event category: ${category}`);
            }
        }

        const kafka = new Kafka({
            clientId: 'furniture-crawler',
            ...kafkaConfig,
            brokers: configuration.brokers,
        });
        this.producer = kafka.producer();
        this.topics = configuration.topics;
    }

    protected async publishBatch(events: readonly EventRecord[]): Promise<void> {
        await this.connect();
        const messagesByTopic = new Map<string, { value: string; headers: Record<string, string> }[]>();
        for (const { category, event, metadata } of events) {
            const topic = this.topics[category];
            const messages = messagesByTopic.get(topic) ?? [];
            messages.push({
                value: JSON.stringify(event),
                headers: {
                    host: metadata.host,
                    region: metadata.region,
                },
            });
            messagesByTopic.set(topic, messages);
        }

        await this.producer.sendBatch({
            topicMessages: [...messagesByTopic].map(([topic, messages]) => ({ topic, messages })),
        });
    }

    protected async closeTransport(): Promise<void> {
        if (this.connectPromise !== undefined) {
            await this.connectPromise;
            await this.producer.disconnect();
            this.connectPromise = undefined;
        }
    }

    private connect(): Promise<void> {
        if (this.connectPromise === undefined) {
            this.connectPromise = this.producer.connect().catch((error: unknown) => {
                this.connectPromise = undefined;
                throw error;
            });
        }
        return this.connectPromise;
    }
}
