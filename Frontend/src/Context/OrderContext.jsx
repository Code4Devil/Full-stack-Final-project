import { createContext, useContext, useEffect, useState } from 'react';
import io from 'socket.io-client';
import config from '../config';

const OrderContext = createContext();

export function OrderProvider({ children }) {
    const [socket, setSocket] = useState(null);
    const [orderUpdates, setOrderUpdates] = useState({});

    useEffect(() => {
        const newSocket = io(config.API_URL);
        
        newSocket.on('connect', () => {
            console.log('Connected to order updates');
        });

        newSocket.on('orderStatusUpdated', (update) => {
            setOrderUpdates(prev => ({
                ...prev,
                [update.orderId]: update
            }));
        });

        setSocket(newSocket);

        return () => newSocket.close();
    }, []);

    const subscribeToOrder = (orderId) => {
        if (socket) {
            socket.emit('subscribeToOrder', orderId);
        }
    };

    const unsubscribeFromOrder = (orderId) => {
        if (socket) {
            socket.emit('unsubscribeFromOrder', orderId);
        }
    };

    return (
        <OrderContext.Provider value={{ orderUpdates, subscribeToOrder, unsubscribeFromOrder }}>
            {children}
        </OrderContext.Provider>
    );
}

export function useOrder() {
    return useContext(OrderContext);
}