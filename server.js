const express = require('express');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { v4: uuidv4 } = require('uuid');
const nodemailer = require('nodemailer');
const path = require('path');

const app = express();
const PORT = 3000;
const SMTP_PORT = 2525;
const DOMAIN = 'localhost';

// In-memory store: mailboxes[address] = [{ id, from, subject, text, html, date }]
const mailboxes = {};

// Clean up mailboxes older than 1 hour
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const addr of Object.keys(mailboxes)) {
    mailboxes[addr] = mailboxes[addr].filter(m => new Date(m.date).getTime() > cutoff);
    if (mailboxes[addr].length === 0) delete mailboxes[addr];
  }
}, 5 * 60 * 1000);

// SMTP server
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onData(stream, session, callback) {
    simpleParser(stream, (err, mail) => {
      if (err) return callback(err);

      const recipients = session.envelope.rcptTo.map(r => r.address.toLowerCase());
      for (const addr of recipients) {
        if (!mailboxes[addr]) mailboxes[addr] = [];
        mailboxes[addr].unshift({
          id: uuidv4(),
          from: mail.from?.text || 'unknown',
          subject: mail.subject || '(no subject)',
          text: mail.text || '',
          html: mail.html || '',
          date: mail.date || new Date(),
        });
        // Keep max 50 emails per mailbox
        if (mailboxes[addr].length > 50) mailboxes[addr].pop();
      }
      callback();
    });
  },
});

smtp.listen(SMTP_PORT, '0.0.0.0', () => {
  console.log(`SMTP server running on port ${SMTP_PORT}`);
});

smtp.on('error', err => console.error('SMTP error:', err.message));

// REST API
app.use(express.static(path.join(__dirname, 'public')));

// Create or validate a mailbox address
app.post('/api/mailbox', express.json(), (req, res) => {
  const { address } = req.body;
  const addr = address?.toLowerCase().trim();
  if (!addr || !addr.includes('@')) {
    return res.status(400).json({ error: 'Invalid address' });
  }
  if (!mailboxes[addr]) mailboxes[addr] = [];
  res.json({ address: addr });
});

// Generate a random address
app.get('/api/generate', (req, res) => {
  const name = Math.random().toString(36).slice(2, 10);
  const address = `${name}@${DOMAIN}`;
  mailboxes[address] = [];
  res.json({ address });
});

// Get emails for an address
app.get('/api/mailbox/:address', (req, res) => {
  const addr = req.params.address.toLowerCase();
  res.json(mailboxes[addr] || []);
});

// Get a single email
app.get('/api/mailbox/:address/:id', (req, res) => {
  const addr = req.params.address.toLowerCase();
  const mail = (mailboxes[addr] || []).find(m => m.id === req.params.id);
  if (!mail) return res.status(404).json({ error: 'Not found' });
  res.json(mail);
});

// Delete an email
app.delete('/api/mailbox/:address/:id', (req, res) => {
  const addr = req.params.address.toLowerCase();
  if (mailboxes[addr]) {
    mailboxes[addr] = mailboxes[addr].filter(m => m.id !== req.params.id);
  }
  res.json({ ok: true });
});

// Send email
app.post('/api/send', express.json(), async (req, res) => {
  const { from, to, subject, text, html } = req.body;
  if (!from || !to || !subject) return res.status(400).json({ error: 'Champs manquants' });

  try {
    const transporter = nodemailer.createTransport({
      host: '127.0.0.1',
      port: SMTP_PORT,
      secure: false,
      tls: { rejectUnauthorized: false },
    });
    await transporter.sendMail({ from, to, subject, text, html });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`Web server running at http://localhost:${PORT}`);
});
