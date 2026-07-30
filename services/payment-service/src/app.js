'use strict';

const express = require('express');
const config = require('./config');
const paymentRoutes = require('./routes/payment.routes');
const { mountDocs } = require('./docs');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/payments', paymentRoutes);

mountDocs(app);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
