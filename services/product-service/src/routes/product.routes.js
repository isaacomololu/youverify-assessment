'use strict';

const express = require('express');
const controller = require('../controllers/product.controller');

const router = express.Router();

router.get('/', controller.listProducts);
router.get('/:productId', controller.getProduct);

module.exports = router;
