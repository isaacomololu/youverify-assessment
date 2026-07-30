'use strict';

const mongoose = require('mongoose');
const Product = require('../models/product.model');
const AppError = require('../utils/app-error');

async function getProduct(req, res, next) {
  try {
    const { productId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      throw new AppError('productId must be a valid id', 422);
    }

    const product = await Product.findById(productId);
    if (!product) {
      throw new AppError('Product not found', 404);
    }

    res.status(200).json({
      message: 'Product retrieved',
      data: product.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

async function listProducts(req, res, next) {
  try {
    const products = await Product.find({});

    res.status(200).json({
      message: 'Products retrieved',
      data: products.map((product) => product.toPublicJSON()),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getProduct, listProducts };
