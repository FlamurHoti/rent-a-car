const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const authController = require('../controllers/authController');
const { authenticate } = require('../middlewares/auth');
const validate = require('../middlewares/validateRequest');
const wrap = require('../middlewares/asyncHandler');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  message: { error: 'Too many attempts. Please try again later.' },
  standardHeaders: true, legacyHeaders: false,
});

// /refresh ekzekutohet sa herë skadon access token-i (~ç'do 15m në një sesion).
// Limit më i lirshëm: 60/min/IP. Çdo abuse i tejkalueshëm zbulohet me reuse
// detection në server, jo nga rate limit. Por mbron nga floods naïve.
const refreshLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60,
  message: { error: 'Too many refresh attempts. Please slow down.' },
  standardHeaders: true, legacyHeaders: false,
});
router.use(authLimiter);

// Rate limit më i rreptë vetëm për /forgot-password — që endpoint-i të
// mos shërbejë si email-spam relay. 3 kërkesa per IP per 15 min.
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 3,
  message: { error: 'Too many password reset requests. Please try again later.' },
  standardHeaders: true, legacyHeaders: false,
});

const registerValidation = [
  body('companyName').trim().notEmpty().withMessage('Company name is required').isLength({ max: 200 }),
  body('companyEmail').trim().isEmail().withMessage('Valid company email required').normalizeEmail(),
  body('name').trim().notEmpty().withMessage('Name is required').isLength({ max: 100 }),
  body('email').trim().isEmail().withMessage('Valid email required').normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required').isLength({ min: 8, max: 128 }).withMessage('Password must be 8–128 characters'),
  body('companyPhone').optional().trim().isLength({ max: 30 }),
  body('companyAddress').optional().trim().isLength({ max: 300 }),
  body('businessNumber').optional().trim().isLength({ max: 50 }),
  body('subscriptionPlan').optional().trim().isLength({ max: 50 }),
  body('subscriptionExpiry').optional().isISO8601(),
];
const loginValidation = [
  body('email').trim().notEmpty().withMessage('Email is required').isEmail().normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required').isLength({ max: 128 }),
];

const forgotPasswordValidation = [
  body('email').trim().notEmpty().withMessage('Email is required').isEmail().normalizeEmail(),
];
const resetPasswordValidation = [
  // 32 byte → 64 hex chars; refuzo tokens jashtë kësaj forme para çdo I/O.
  body('token').isString().isLength({ min: 64, max: 64 }).matches(/^[a-f0-9]+$/i).withMessage('Invalid token format'),
  body('newPassword').isString().isLength({ min: 8, max: 128 }).withMessage('Password must be 8–128 characters'),
];

router.post('/register', registerValidation, validate, wrap(authController.register));
router.post('/login', loginValidation, validate, wrap(authController.login));
// /refresh dhe /logout marrin token-in te body — jo header — sepse access-i mund
// të jetë skaduar. Refresh-limiter aplikohet direkt, JO authLimiter, që sesionet
// aktive të mos bllokohen kur ndahen IP-të (NAT/proxy).
router.post('/refresh', refreshLimiter, wrap(authController.refresh));
router.post('/logout',  refreshLimiter, wrap(authController.logout));
router.get('/me', authenticate, wrap(authController.me));
router.post('/forgot-password', forgotPasswordLimiter, forgotPasswordValidation, validate, wrap(authController.forgotPassword));
router.post('/reset-password', resetPasswordValidation, validate, wrap(authController.resetPassword));

module.exports = router;
