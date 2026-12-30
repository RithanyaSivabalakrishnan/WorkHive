// Sends email through Gmail. Used for login, reset and "is this you?" codes.
const nodemailer = require('nodemailer');

const NOT_AVAILABLE = 'This server cannot send email yet, so codes are not available.';
const canSendEmail = () => Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS);

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 587,
  secure: false, // port 587 starts plain and then switches to encryption (STARTTLS)
  requireTLS: true,
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }, // a Google app password
  connectionTimeout: 10000, // some hosts block email ports: fail after 10 s, not 2 minutes
});

const sendEmail = ({ to, subject, html }) =>
  transporter.sendMail({ from: `"WorkHive Security" <${process.env.EMAIL_USER}>`, to, subject, html });

// Called once at startup, to show a wrong password in the log before anyone needs a code
function checkEmail() {
  if (!canSendEmail()) return console.log('ℹ️  Email is not set up: 2FA and password reset are switched off');
  transporter.verify((error) => {
    if (error) console.error('❌ Mailer config error:', error.message);
    else console.log('✅ Mailer ready to send');
  });
}

module.exports = { canSendEmail, sendEmail, checkEmail, NOT_AVAILABLE };
