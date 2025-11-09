const { JaegerExporter } = require('@opentelemetry/exporter-jaeger');
const { BatchSpanProcessor } = require('@opentelemetry/sdk-trace-base');
const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const { registerInstrumentations } = require('@opentelemetry/instrumentation');
const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');
const { MongoDBInstrumentation } = require('@opentelemetry/instrumentation-mongodb');
const { Resource } = require('@opentelemetry/resources');
const { SemanticResourceAttributes } = require('@opentelemetry/semantic-conventions');

function setupTracing(serviceName) {
    const provider = new NodeTracerProvider({
        resource: new Resource({
            [SemanticResourceAttributes.SERVICE_NAME]: serviceName,
        }),
    });

    const jaegerExporter = new JaegerExporter({
        endpoint: `http://${process.env.JAEGER_AGENT_HOST}:14250`,
    });

    provider.addSpanProcessor(new BatchSpanProcessor(jaegerExporter));
    provider.register();

    registerInstrumentations({
        instrumentations: [
            new ExpressInstrumentation(),
            new MongoDBInstrumentation(),
        ],
    });

    return provider.getTracer(serviceName);
}

module.exports = setupTracing;