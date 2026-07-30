'use strict';

const mongoose = require('mongoose');
const Customer = require('../models/customer.model');
const AppError = require('../utils/app-error');

async function getCustomer(req, res, next) {
  try {
    const { customerId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      throw new AppError('customerId must be a valid id', 422);
    }

    const customer = await Customer.findById(customerId);
    if (!customer) {
      throw new AppError('Customer not found', 404);
    }

    res.status(200).json({
      message: 'Customer retrieved',
      data: customer.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

async function listCustomers(req, res, next) {
  try {
    const customers = await Customer.find({});

    res.status(200).json({
      message: 'Customers retrieved',
      data: customers.map((customer) => customer.toPublicJSON()),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getCustomer, listCustomers };
