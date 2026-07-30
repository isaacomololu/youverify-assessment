'use strict';

const express = require('express');
const controller = require('../controllers/customer.controller');

const router = express.Router();

router.get('/', controller.listCustomers);
router.get('/:customerId', controller.getCustomer);

module.exports = router;
