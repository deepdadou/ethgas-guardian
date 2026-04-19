#!/usr/bin/env node

import { GasGuardian } from './lib/gas-guardian.js';
import { ConfigManager } from './lib/config.js';
import { AlertManager } from './lib/alerts.js';
import chalk from 'chalk';
import { Command } from 'commander';
import ora from 'ora';
import cliui from 'cliui';

const program = new Command();
const config = new ConfigManager();
const guardian = new GasGuardian(config);
const alerts = new AlertManager(config, guardian);

program
  .name('ethgas-guardian')
  .description('Real-time Ethereum gas price monitor - Find the best time to transact')
  .version('1.0.0');

// Main command - Show current gas prices
program
  .command('now')
  .description('Show current gas prices across multiple sources')
  .option('-n, --network <network>', 'Network to check', 'mainnet')
  .option('-j, --json', 'Output as JSON')
  .action(async (options) => {
    const spinner = ora('Fetching gas prices...').start();
    try {
      const gasData = await guardian.getGasPrices(options.network);
      spinner.stop();
      
      if (options.json) {
        console.log(JSON.stringify(gasData, null, 2));
      } else {
        displayGasTable(gasData);
        displayRecommendation(gasData);
      }
    } catch (error) {
      spinner.fail(`Error: ${error.message}`);
      process.exit(1);
    }
  });

// Watch command - Continuous monitoring
program
  .command('watch')
  .description('Continuously monitor gas prices')
  .option('-i, --interval <seconds>', 'Refresh interval in seconds', '30')
  .option('-t, --threshold <gwei>', 'Alert threshold in gwei')
  .option('-n, --network <network>', 'Network to monitor', 'mainnet')
  .action(async (options) => {
    const interval = parseInt(options.interval) * 1000;
    
    console.log(chalk.cyan.bold('\n🛡️  ETH Gas Guardian - Live Monitor\n'));
    console.log(chalk.gray(`Network: ${options.network}`));
    console.log(chalk.gray(`Refresh: ${options.interval}s`));
    if (options.threshold) {
      console.log(chalk.gray(`Alert threshold: ${options.threshold} gwei`));
    }
    console.log(chalk.gray('Press Ctrl+C to stop\n'));
    
    const displayUpdate = async () => {
      try {
        const gasData = await guardian.getGasPrices(options.network);
        console.clear();
        console.log(chalk.cyan.bold('\n🛡️  ETH Gas Guardian - Live Monitor\n'));
        console.log(chalk.gray(`Last updated: ${new Date().toLocaleTimeString()}`));
        displayGasTable(gasData);
        displayRecommendation(gasData);
        
        if (options.threshold && gasData.standard < parseFloat(options.threshold)) {
          console.log(chalk.green.bold('\n🔔 ALERT: Gas price below threshold!'));
        }
      } catch (error) {
        console.error(chalk.red(`Error: ${error.message}`));
      }
    };
    
    await displayUpdate();
    setInterval(displayUpdate, interval);
  });

// Alert command - Set price alerts
program
  .command('alert')
  .description('Set gas price alerts')
  .option('-t, --threshold <gwei>', 'Alert threshold in gwei', '20')
  .option('-d, --duration <minutes>', 'How long to monitor', '60')
  .option('-w, --webhook <url>', 'Webhook URL for notifications')
  .option('-n, --network <network>', 'Network to monitor', 'mainnet')
  .action(async (options) => {
    const threshold = parseFloat(options.threshold);
    const duration = parseInt(options.duration) * 60 * 1000;
    
    console.log(chalk.cyan.bold('\n🔔 Gas Alert Monitor\n'));
    console.log(chalk.gray(`Threshold: ${threshold} gwei`));
    console.log(chalk.gray(`Duration: ${options.duration} minutes`));
    console.log(chalk.gray(`Network: ${options.network}`));
    console.log(chalk.gray('Waiting for gas price to drop below threshold...\n'));
    
    const startTime = Date.now();
    let alerted = false;
    
    const checkInterval = setInterval(async () => {
      if (Date.now() - startTime > duration) {
        console.log(chalk.yellow('\n⏱️  Alert duration expired'));
        clearInterval(checkInterval);
        return;
      }
      
      try {
        const gasData = await guardian.getGasPrices(options.network);
        process.stdout.write('.');
        
        if (gasData.standard <= threshold && !alerted) {
          alerted = true;
          console.log(chalk.green.bold(`\n\n🔔 ALERT TRIGGERED! Gas is now ${gasData.standard} gwei\n`));
          displayGasTable(gasData);
          
          if (options.webhook) {
            await alerts.sendWebhook(options.webhook, {
              threshold,
              current: gasData.standard,
              gasData
            });
            console.log(chalk.gray('Webhook notification sent'));
          }
          
          clearInterval(checkInterval);
        }
      } catch (error) {
        process.stdout.write(chalk.red('x'));
      }
    }, 15000);
  });

// History command - View gas price history
program
  .command('history')
  .description('View gas price history and trends')
  .option('-h, --hours <hours>', 'Hours to look back', '24')
  .option('-n, --network <network>', 'Network', 'mainnet')
  .action(async (options) => {
    const spinner = ora('Fetching gas price history...').start();
    try {
      const history = await guardian.getGasHistory(options.network, parseInt(options.hours));
      spinner.stop();
      
      displayHistory(history, parseInt(options.hours));
    } catch (error) {
      spinner.fail(`Error: ${error.message}`);
      process.exit(1);
    }
  });

// Estimate command - Estimate transaction costs
program
  .command('estimate')
  .description('Estimate transaction cost in USD')
  .option('-g, --gas <units>', 'Gas units for transaction', '21000')
  .option('-p, --price <usd>', 'ETH price in USD (auto-fetch if not provided)')
  .option('-n, --network <network>', 'Network', 'mainnet')
  .action(async (options) => {
    const spinner = ora('Calculating transaction cost...').start();
    try {
      const gasUnits = parseInt(options.gas);
      const gasData = await guardian.getGasPrices(options.network);
      const ethPrice = options.price ? parseFloat(options.price) : await guardian.getEthPrice();
      spinner.stop();
      
      displayCostEstimate(gasData, gasUnits, ethPrice);
    } catch (error) {
      spinner.fail(`Error: ${error.message}`);
      process.exit(1);
    }
  });

// Compare command - Compare gas across networks
program
  .command('compare')
  .description('Compare gas prices across L2s and sidechains')
  .action(async () => {
    const spinner = ora('Fetching gas prices across networks...').start();
    try {
      const networks = ['mainnet', 'arbitrum', 'optimism', 'base', 'polygon'];
      const results = await guardian.compareNetworks(networks);
      spinner.stop();
      
      displayNetworkComparison(results);
    } catch (error) {
      spinner.fail(`Error: ${error.message}`);
      process.exit(1);
    }
  });

// Config command
program
  .command('config')
  .description('Manage configuration')
  .option('-s, --set <key=value>', 'Set a config value')
  .option('-l, --list', 'List current config')
  .action((options) => {
    if (options.list) {
      const currentConfig = config.getAll();
      console.log(chalk.cyan.bold('\n⚙️  Current Configuration\n'));
      console.log(JSON.stringify(currentConfig, null, 2));
    } else if (options.set) {
      const [key, value] = options.set.split('=');
      config.set(key, value);
      console.log(chalk.green(`✓ Set ${key} = ${value}`));
    } else {
      console.log(chalk.yellow('Use --set or --list option'));
    }
  });

function displayGasTable(gasData) {
  const ui = cliui({ width: 80 });
  
  ui.div(
    { text: chalk.bold('Speed'), width: 15 },
    { text: chalk.bold('Gas Price'), width: 15 },
    { text: chalk.bold('Time'), width: 20 },
    { text: chalk.bold('Best For'), width: 30 }
  );
  
  ui.div(
    { text: '🚀 Rapid', width: 15 },
    { text: chalk.green(`${gasData.rapid} gwei`), width: 15 },
    { text: '< 15s', width: 20 },
    { text: 'Urgent transactions', width: 30 }
  );
  
  ui.div(
    { text: '⚡ Fast', width: 15 },
    { text: chalk.yellow(`${gasData.fast} gwei`), width: 15 },
    { text: '< 60s', width: 20 },
    { text: 'Normal transfers', width: 30 }
  );
  
  ui.div(
    { text: '📊 Standard', width: 15 },
    { text: chalk.cyan(`${gasData.standard} gwei`), width: 15 },
    { text: '< 3m', width: 20 },
    { text: 'Most transactions', width: 30 }
  );
  
  ui.div(
    { text: '🐢 Slow', width: 15 },
    { text: chalk.blue(`${gasData.slow} gwei`), width: 15 },
    { text: '< 10m', width: 20 },
    { text: 'Non-urgent tasks', width: 30 }
  );
  
  console.log(ui.toString());
  
  if (gasData.sources) {
    console.log(chalk.gray(`\nSources: ${gasData.sources.join(', ')}`));
    console.log(chalk.gray(`Base fee: ${gasData.baseFee?.toFixed(2) || 'N/A'} gwei`));
    console.log(chalk.gray(`Priority fee: ${gasData.priorityFee?.toFixed(2) || 'N/A'} gwei`));
  }
}

function displayRecommendation(gasData) {
  console.log(chalk.cyan.bold('\n💡 Recommendation:\n'));
  
  if (gasData.standard < 15) {
    console.log(chalk.green('✅ Excellent time to transact! Gas is very low.'));
    console.log(chalk.green('   Perfect for complex DeFi operations and contract deployments.'));
  } else if (gasData.standard < 30) {
    console.log(chalk.yellow('👍 Good time to transact. Gas is moderate.'));
    console.log(chalk.yellow('   Suitable for most transactions including swaps and NFT mints.'));
  } else if (gasData.standard < 50) {
    console.log(chalk.orange('⚠️  Gas is elevated. Consider waiting if not urgent.'));
    console.log(chalk.orange('   Standard transfers are still reasonable.'));
  } else if (gasData.standard < 100) {
    console.log(chalk.red('🚨 Gas is HIGH! Only transact if necessary.'));
    console.log(chalk.red('   Consider using L2s or waiting for lower gas.'));
  } else {
    console.log(chalk.red.bold('⛔ Gas is EXTREMELY HIGH! Avoid transactions if possible.'));
    console.log(chalk.red.bold('   Network is congested. Best to wait or use L2s.'));
  }
  
  // Best time suggestion
  console.log(chalk.gray(`\n📅 Best time to transact: ${guardian.getBestTimeSuggestion()}`));
}

function displayHistory(history, hours) {
  console.log(chalk.cyan.bold(`\n📈 Gas Price History (${hours}h)\n`));
  
  const ui = cliui({ width: 80 });
  
  ui.div(
    { text: chalk.bold('Time'), width: 25 },
    { text: chalk.bold('Low'), width: 15 },
    { text: chalk.bold('Average'), width: 15 },
    { text: chalk.bold('High'), width: 15 }
  );
  
  history.forEach(point => {
    ui.div(
      { text: point.time, width: 25 },
      { text: chalk.green(`${point.low} gwei`), width: 15 },
      { text: chalk.yellow(`${point.avg} gwei`), width: 15 },
      { text: chalk.red(`${point.high} gwei`), width: 15 }
    );
  });
  
  console.log(ui.toString());
  
  // Trend analysis
  if (history.length >= 2) {
    const recent = history[history.length - 1].avg;
    const older = history[0].avg;
    const trend = recent < older ? 'decreasing' : recent > older ? 'increasing' : 'stable';
    
    console.log(chalk.gray(`\n📊 Trend: Gas is ${trend} over the past ${hours} hours`));
  }
}

function displayCostEstimate(gasData, gasUnits, ethPrice) {
  console.log(chalk.cyan.bold(`\n💰 Transaction Cost Estimate\n`));
  console.log(chalk.gray(`Gas Units: ${gasUnits.toLocaleString()}`));
  console.log(chalk.gray(`ETH Price: $${ethPrice.toLocaleString()}\n`));
  
  const ui = cliui({ width: 80 });
  
  ui.div(
    { text: chalk.bold('Speed'), width: 15 },
    { text: chalk.bold('Gas Price'), width: 15 },
    { text: chalk.bold('ETH Cost'), width: 20 },
    { text: chalk.bold('USD Cost'), width: 20 }
  );
  
  ['rapid', 'fast', 'standard', 'slow'].forEach(speed => {
    const gwei = gasData[speed];
    const ethCost = (gwei * gasUnits) / 1e9;
    const usdCost = ethCost * ethPrice;
    
    ui.div(
      { text: speed.charAt(0).toUpperCase() + speed.slice(1), width: 15 },
      { text: `${gwei} gwei`, width: 15 },
      { text: `${ethCost.toFixed(6)} ETH`, width: 20 },
      { text: chalk.green(`$${usdCost.toFixed(2)}`), width: 20 }
    );
  });
  
  console.log(ui.toString());
  
  console.log(chalk.gray('\n💡 Tip: Use "standard" for most transactions to save on costs'));
}

function displayNetworkComparison(results) {
  console.log(chalk.cyan.bold('\n🌐 Gas Price Comparison Across Networks\n'));
  
  const ui = cliui({ width: 90 });
  
  ui.div(
    { text: chalk.bold('Network'), width: 15 },
    { text: chalk.bold('Gas Price'), width: 15 },
    { text: chalk.bold('vs Mainnet'), width: 15 },
    { text: chalk.bold('Avg Tx Cost'), width: 20 },
    { text: chalk.bold('Savings'), width: 20 }
  );
  
  const mainnetGas = results.find(r => r.network === 'mainnet')?.standard || 1;
  
  results.forEach(result => {
    const savings = result.network !== 'mainnet' 
      ? ((mainnetGas - result.standard) / mainnetGas * 100).toFixed(0) + '%'
      : '-';
    
    const cost = ((result.standard * 21000) / 1e9 * 2000).toFixed(4);
    
    ui.div(
      { text: result.network.charAt(0).toUpperCase() + result.network.slice(1), width: 15 },
      { text: `${result.standard} gwei`, width: 15 },
      { text: result.network === 'mainnet' ? 'baseline' : `${(result.standard / mainnetGas * 100).toFixed(0)}%`, width: 15 },
      { text: `$${cost}`, width: 20 },
      { text: chalk.green(savings), width: 20 }
    );
  });
  
  console.log(ui.toString());
  
  console.log(chalk.gray('\n💡 Consider using L2s for significant gas savings!'));
}

program.parse();
