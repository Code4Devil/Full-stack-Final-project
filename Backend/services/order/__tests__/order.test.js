const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createServer } = require('http');
const { Server } = require('socket.io');
const { io: Client } = require('socket.io-client');

const app = require('../index');
const Order = require('../models/Order');

describe('Order Service', () => {
    let mongoServer;
    let httpServer;
    let ioServer;
    let ioClient;

    beforeAll(async () => {
        // Setup in-memory MongoDB
        mongoServer = await MongoMemoryServer.create();
        await mongoose.connect(mongoServer.getUri());

        // Setup Socket.IO server
        httpServer = createServer(app);
        ioServer = new Server(httpServer);
        httpServer.listen(0);

        // Setup Socket.IO client
        const address = httpServer.address();
        ioClient = Client(`http://localhost:${address.port}`);
        await new Promise(resolve => ioClient.on('connect', resolve));
    });

    afterAll(async () => {
        await mongoose.disconnect();
        await mongoServer.stop();
        ioClient.close();
        httpServer.close();
    });

    beforeEach(async () => {
        await Order.deleteMany({});
    });

    describe('POST /api/orders', () => {
        it('should create a new order', async () => {
            const orderData = {
                items: [
                    {
                        product: new mongoose.Types.ObjectId(),
                        quantity: 2
                    }
                ],
                customer: {
                    name: 'Test User',
                    email: 'test@example.com'
                }
            };

            const response = await request(app)
                .post('/api/orders')
                .send(orderData)
                .expect(201);

            expect(response.body).toHaveProperty('_id');
            expect(response.body.status).toBe('PENDING');
        });

        it('should emit order status update via WebSocket', (done) => {
            ioClient.on('orderStatusUpdated', (update) => {
                expect(update).toHaveProperty('orderId');
                expect(update.status).toBe('PENDING');
                done();
            });

            request(app)
                .post('/api/orders')
                .send({
                    items: [{ product: new mongoose.Types.ObjectId(), quantity: 1 }],
                    customer: { name: 'Test', email: 'test@example.com' }
                });
        });
    });

    describe('Kafka event handling', () => {
        it('should update order status on inventory reserved event', async () => {
            // Create test order
            const order = await Order.create({
                items: [{ product: new mongoose.Types.ObjectId(), quantity: 1 }],
                status: 'PENDING'
            });

            // Simulate Kafka event
            await kafkaClient.publishEvent('inventory-reserved', {
                orderId: order._id
            });

            // Wait for status update
            await new Promise(resolve => setTimeout(resolve, 1000));

            const updatedOrder = await Order.findById(order._id);
            expect(updatedOrder.status).toBe('INVENTORY_RESERVED');
        });
    });
});