'use strict';

const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    paymentReference: { type: String, required: true },
    status: { type: String, required: true },
    occurredAt: { type: Date, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Transaction', transactionSchema);
