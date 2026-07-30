'use strict';

const express = require('express');
const controller = require('../controllers/order.controller');

const router = express.Router();

router.post('/', controller.createOrder);
router.get('/:orderId', controller.getOrder);

module.exports = router;
