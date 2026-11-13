const express = require("express");
const { login, signup } = require("../controllers/authController");
const { loginValidation, signupValidation } = require("../middleware/validationMiddleware");
const { loginRateLimiter } = require("../middleware/rateLimitMiddleware");

const router = express.Router();

router.post(
  "/login",
  loginRateLimiter,
  loginValidation,
  login
);

router.post("/signup", signupValidation, signup);

module.exports = router;
