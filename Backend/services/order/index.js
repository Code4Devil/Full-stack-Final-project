const express = require('express');
const mongoose = require('mongoose');
const { createServer } = require('http');
const { Server } = require('socket.io');
const winston = require('winston');
const KafkaClient = require('../../shared/kafka');
const setupTracing = require('../../shared/tracing');

// Initialize tracer
const tracer = setupTracing('order-service');

// Setup Winston logger
const logger = winston.createLogger({
    format: winston.format.json(),
    transports: [
        new winston.transports.Console(),
        new winston.transports.File({ filename: 'error.log', level: 'error' }),
        new winston.transports.File({ filename: 'combined.log' })
    ]
});

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
    cors: {
        origin: process.env.FRONTEND_URL || 'http://localhost:5173',
        methods: ['GET', 'POST']
    }
});

// Initialize Kafka client
const kafkaClient = new KafkaClient(
    process.env.KAFKA_BROKERS || 'localhost:9092',
    'order-service'
);

// Kafka topics
const TOPICS = {
    ORDER_CREATED: 'order-created',
    ORDER_UPDATED: 'order-updated',
    INVENTORY_RESERVED: 'inventory-reserved',
    INVENTORY_FAILED: 'inventory-failed',
    PAYMENT_PROCESSED: 'payment-processed',
    PAYMENT_FAILED: 'payment-failed',
    ORDER_SHIPPED: 'order-shipped',
    DEAD_LETTER_QUEUE: 'dead-letter-queue'
};

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true
}).then(() => {
    logger.info('Connected to MongoDB');
}).catch(err => {
    logger.error('MongoDB connection error:', err);
});

// Middleware
app.use(express.json());

// Event handlers
async function handleOrderCreated(order) {
    const span = tracer.startSpan('handle-order-created');
    try {
        logger.info('New order created:', { orderId: order._id });
        
        // Publish event to reserve inventory
        await kafkaClient.publishEvent(TOPICS.INVENTORY_RESERVED, {
            orderId: order._id,
            items: order.items
        });

        // Notify connected clients via WebSocket
        io.emit('orderStatusUpdated', {
            orderId: order._id,
            status: 'PENDING',
            timestamp: new Date()
        });

    } catch (error) {
        logger.error('Error handling order creation:', error);
        span.setStatus({ code: 1, message: error.message });
    } finally {
        span.end();
    }
}

// Routes
app.post('/api/orders', async (req, res) => {
    const span = tracer.startSpan('create-order');
    try {
        const { items, customer } = req.body;
        
        // Create order in database
        const order = await Order.create({
            items,
            customer,
            status: 'PENDING'
        });

        // Publish order created event
        await kafkaClient.publishEvent(TOPICS.ORDER_CREATED, order);

        res.status(201).json(order);
    } catch (error) {
        logger.error('Error creating order:', error);
        res.status(500).json({ error: error.message });
    } finally {
        span.end();
    }
});

// Kafka event subscriptions
async function setupKafkaSubscriptions() {
    try {
        await kafkaClient.connect();

        // Subscribe to inventory events
        await kafkaClient.subscribe(TOPICS.INVENTORY_RESERVED, 'order-group', async (event) => {
            const order = await Order.findById(event.orderId);
            if (order) {
                order.status = 'INVENTORY_RESERVED';
                await order.save();
                io.emit('orderStatusUpdated', { orderId: order._id, status: order.status });
            }
        });

        // Subscribe to payment events
        await kafkaClient.subscribe(TOPICS.PAYMENT_PROCESSED, 'order-group', async (event) => {
            const order = await Order.findById(event.orderId);
            if (order) {
                order.status = 'PAYMENT_PROCESSED';
                await order.save();
                io.emit('orderStatusUpdated', { orderId: order._id, status: order.status });
            }
        });

        // Subscribe to shipping events
        await kafkaClient.subscribe(TOPICS.ORDER_SHIPPED, 'order-group', async (event) => {
            const order = await Order.findById(event.orderId);
            if (order) {
                order.status = 'SHIPPED';
                await order.save();
                io.emit('orderStatusUpdated', { orderId: order._id, status: order.status });
            }
        });

    } catch (error) {
        logger.error('Error setting up Kafka subscriptions:', error);
        process.exit(1);
    }
}

// Start server
const PORT = process.env.PORT || 5001;
httpServer.listen(PORT, async () => {
    logger.info(`Order service listening on port ${PORT}`);
    await setupKafkaSubscriptions();
});

// Graceful shutdown
process.on('SIGTERM', async () => {
    logger.info('SIGTERM received. Shutting down gracefully...');
    await kafkaClient.disconnect();
    await mongoose.disconnect();
    httpServer.close();
    process.exit(0);
});