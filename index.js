// Discord Wallet Tracker Bot
const { Client, GatewayIntentBits, EmbedBuilder, REST, Routes } = require('discord.js');
const { Alchemy, Network } = require('alchemy-sdk');
const sqlite3 = require('sqlite3').verbose();

// Configuration
const CONFIG = {
  DISCORD_TOKEN: process.env.DISCORD_TOKEN,
  ALCHEMY_API_KEY: process.env.ALCHEMY_API_KEY,
  GUILD_ID: '1466323515408912467',
  CHANNEL_ID: '1466323639745122462',
  ROLE_NAME: 'Nft ping'
};

// Initialize Discord Client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
  ]
});

// Initialize Alchemy
const alchemy = new Alchemy({
  apiKey: CONFIG.ALCHEMY_API_KEY,
  network: Network.ETH_MAINNET,
});

// Initialize SQLite Database
const db = new sqlite3.Database('./wallets.db');

// Create wallets table
db.run(`
  CREATE TABLE IF NOT EXISTS wallets (
    address TEXT PRIMARY KEY,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Register Slash Commands
const commands = [
  {
    name: 'add_wallet',
    description: 'Add a wallet address to monitor',
    options: [{
      name: 'address',
      type: 3,
      description: 'Ethereum wallet address',
      required: true
    }]
  },
  {
    name: 'remove_wallet',
    description: 'Remove a wallet address from monitoring',
    options: [{
      name: 'address',
      type: 3,
      description: 'Ethereum wallet address',
      required: true
    }]
  },
  {
    name: 'list_wallets',
    description: 'List all monitored wallets'
  },
  {
    name: 'ping',
    description: 'Check if the bot is online'
  }
];

// Bot Ready Event
client.once('ready', async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  
  // Register commands
  const rest = new REST({ version: '10' }).setToken(CONFIG.DISCORD_TOKEN);
  try {
    await rest.put(
      Routes.applicationGuildCommands(client.user.id, CONFIG.GUILD_ID),
      { body: commands }
    );
    console.log('✅ Slash commands registered');
  } catch (error) {
    console.error('Error registering commands:', error);
  }

  // Start monitoring wallets
  startMonitoring();
});

// Handle Slash Commands
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName, options } = interaction;

  if (commandName === 'ping') {
    await interaction.reply('🏓 Pong! Bot is online and monitoring wallets.');
  }

  if (commandName === 'add_wallet') {
    const address = options.getString('address').toLowerCase();
    
    if (!address.startsWith('0x') || address.length !== 42) {
      return interaction.reply('❌ Invalid Ethereum address format!');
    }

    db.run('INSERT OR IGNORE INTO wallets (address) VALUES (?)', [address], function(err) {
      if (err) {
        interaction.reply('❌ Error adding wallet!');
      } else if (this.changes > 0) {
        interaction.reply(`✅ Now monitoring wallet: \`${address}\``);
      } else {
        interaction.reply(`⚠️ Wallet already being monitored: \`${address}\``);
      }
    });
  }

  if (commandName === 'remove_wallet') {
    const address = options.getString('address').toLowerCase();
    
    db.run('DELETE FROM wallets WHERE address = ?', [address], function(err) {
      if (err) {
        interaction.reply('❌ Error removing wallet!');
      } else if (this.changes > 0) {
        interaction.reply(`✅ Stopped monitoring wallet: \`${address}\``);
      } else {
        interaction.reply(`⚠️ Wallet not found: \`${address}\``);
      }
    });
  }

  if (commandName === 'list_wallets') {
    db.all('SELECT address, added_at FROM wallets', [], (err, rows) => {
      if (err || rows.length === 0) {
        return interaction.reply('📭 No wallets are being monitored.');
      }

      const walletList = rows.map((row, i) => 
        `${i + 1}. \`${row.address}\` (added: ${new Date(row.added_at).toLocaleDateString()})`
      ).join('\n');

      interaction.reply(`📊 Monitored Wallets (${rows.length}):\n${walletList}`);
    });
  }
});

// Monitor Wallets
function startMonitoring() {
  console.log('🔍 Starting wallet monitoring...');

  db.all('SELECT address FROM wallets', [], (err, rows) => {
    if (err || rows.length === 0) {
      console.log('No wallets to monitor yet.');
      return;
    }

    rows.forEach(row => {
      subscribeToWallet(row.address);
    });
  });

  // Re-check for new wallets every 5 minutes
  setInterval(() => {
    db.all('SELECT address FROM wallets', [], (err, rows) => {
      if (!err && rows.length > 0) {
        rows.forEach(row => subscribeToWallet(row.address));
      }
    });
  }, 5 * 60 * 1000);
}

// Subscribe to wallet transactions
function subscribeToWallet(address) {
  alchemy.ws.on(
    {
      method: 'alchemy_pendingTransactions',
      fromAddress: address
    },
    (tx) => handleTransaction(tx, 'outgoing', address)
  );

  alchemy.ws.on(
    {
      method: 'alchemy_pendingTransactions',
      toAddress: address
    },
    (tx) => handleTransaction(tx, 'incoming', address)
  );

  console.log(`👀 Monitoring: ${address}`);
}

// Handle Transaction
async function handleTransaction(tx, type, walletAddress) {
  const channel = client.channels.cache.get(CONFIG.CHANNEL_ID);
  if (!channel) return;

  // Get role
  const guild = client.guilds.cache.get(CONFIG.GUILD_ID);
  const role = guild.roles.cache.find(r => r.name === CONFIG.ROLE_NAME);

  // Convert value from wei to ETH
  const valueInEth = tx.value ? (parseInt(tx.value, 16) / 1e18).toFixed(6) : '0';

  const embed = new EmbedBuilder()
    .setColor(type === 'incoming' ? '#00ff00' : '#ff0000')
    .setTitle(`${type === 'incoming' ? '📥' : '📤'} ${type.toUpperCase()} Transaction`)
    .addFields(
      { name: '💼 Wallet', value: `\`${walletAddress}\``, inline: false },
      { name: 'From', value: `\`${tx.from || 'N/A'}\``, inline: true },
      { name: 'To', value: `\`${tx.to || 'N/A'}\``, inline: true },
      { name: '💰 Value', value: `${valueInEth} ETH`, inline: true },
      { name: '🔗 Transaction Hash', value: `[View on Etherscan](https://etherscan.io/tx/${tx.hash})`, inline: false }
    )
    .setTimestamp()
    .setFooter({ text: 'Wallet Tracker Bot' });

  const message = role ? `${role}` : '';
  
  channel.send({ content: message, embeds: [embed] });
  console.log(`🔔 Alert sent for ${type} transaction: ${tx.hash}`);
}

// Login
client.login(CONFIG.DISCORD_TOKEN);
