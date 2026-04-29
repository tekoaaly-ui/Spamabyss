const bcrypt = require('bcryptjs');
const readline = require('readline');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

rl.question('Usuario [admin]: ', (username) => {
  username = username || 'admin';
  rl.question('Contrasena: ', (password) => {
    if (!password) {
      console.error('La contrasena no puede estar vacia.');
      rl.close();
      return;
    }

    const hash = bcrypt.hashSync(password, 12);
    console.log('\nAnade estas variables a tu .env:\n');
    console.log(`DASHBOARD_USER=${username}`);
    console.log(`DASHBOARD_PASSWORD_HASH=${hash}`);
    console.log('\nY elimina o comenta DASHBOARD_PASSWORD para usar el hash.');
    rl.close();
  });
});
