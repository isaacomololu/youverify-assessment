'use strict';

const mongoose = require('mongoose');

/**
 * Order statuses. Only `pending` is written in this scope — the brief
 * specifies the persisted order and the response both carry `pending`, and
 * no payment-confirmation path exists to advance it. The other two are
 * reserved for that future transition.
 */
const ORDER_STATUSES = ['pending', 'paid', 'failed'];

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    orderStatus: {
      type: String,
      required: true,
      enum: ORDER_STATUSES,
      default: 'pending',
    },
    paymentReference: { type: String, default: null },
  },
  { timestamps: true }
);

/** The four fields the brief requires in the customer-facing response. */
orderSchema.methods.toOrderConfirmation = function toOrderConfirmation() {
  return {
    customerId: this.customerId,
    orderId: this.orderId,
    productId: this.productId,
    orderStatus: this.orderStatus,
  };
};

orderSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    orderId: this.orderId,
    customerId: this.customerId,
    productId: this.productId,
    amount: this.amount,
    orderStatus: this.orderStatus,
    paymentReference: this.paymentReference,
  };
};

const Order = mongoose.model('Order', orderSchema);
Order.ORDER_STATUSES = ORDER_STATUSES;

module.exports = Order;
