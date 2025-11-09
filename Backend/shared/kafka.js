const { Kafka } = require('kafkajs');
const { v4: uuidv4 } = require('uuid');

class KafkaClient {
    constructor(brokers, clientId) {
        this.kafka = new Kafka({
            clientId,
            brokers: brokers.split(','),
        });
        this.producer = this.kafka.producer();
        this.consumers = new Map();
    }

    async connect() {
        await this.producer.connect();
    }

    async disconnect() {
        await this.producer.disconnect();
        for (const consumer of this.consumers.values()) {
            await consumer.disconnect();
        }
    }

    async publishEvent(topic, event, key = uuidv4()) {
        try {
            await this.producer.send({
                topic,
                messages: [
                    {
                        key,
                        value: JSON.stringify({
                            ...event,
                            eventId: uuidv4(),
                            timestamp: new Date().toISOString(),
                        }),
                    },
                ],
            });
            return true;
        } catch (error) {
            console.error('Error publishing event:', error);
            return false;
        }
    }

    async subscribe(topic, groupId, handler, options = {}) {
        const consumer = this.kafka.consumer({ groupId });
        await consumer.connect();
        await consumer.subscribe({ topic });

        await consumer.run({
            eachMessage: async ({ topic, partition, message }) => {
                try {
                    const event = JSON.parse(message.value.toString());
                    await handler(event, {
                        topic,
                        partition,
                        offset: message.offset,
                        timestamp: message.timestamp,
                    });
                } catch (error) {
                    console.error('Error processing message:', error);
                    // Implement DLQ logic here
                    await this.publishEvent('dead-letter-queue', {
                        originalTopic: topic,
                        originalMessage: message.value.toString(),
                        error: error.message,
                    });
                }
            },
            ...options,
        });

        this.consumers.set(topic, consumer);
        return consumer;
    }
}

module.exports = KafkaClient;