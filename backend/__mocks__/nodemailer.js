// Jest uses this file instead of the real nodemailer, so tests never send email.
const sendMail = jest.fn().mockResolvedValue({});

module.exports = {
  createTransport: () => ({ sendMail, verify: jest.fn() }),
  sendMail,
};
