import axios from 'axios';
import { ConfigManager } from './config.js';

export class GasGuardian {
  constructor(config) {
    this.config = config || new ConfigManager();
    this.cache = new Map();
    this.cacheTimeout = 10000; // 10 seconds
    this.sources = {
      ethGasStation: this.fetchFromEthGasStation.bind(this),
      etherscan: this.fetchFromEtherscan.bind(this),
      blockNative: this.fetchFromBlockNative.bind(this),
      gasNow: this.fetchFromGasNow.bind(this)
    };
    
    // API keys (can be overridden via config)
    this.apiKeys = {
      etherscan: this.config.get('etherscanApiKey') || process.env.ETHERSCAN_API_KEY,
      blocknative: this.config.get('blocknativeApiKey') || process.env.BLOCKNATIVE_API_KEY
    };
    
    // Network RPC endpoints
    this.rpcEndpoints = {
      mainnet: 'https://eth.llamarpc.com',
      arbitrum: 'https://arb1.arbitrum.io/rpc',
      optimism: 'https://mainnet.optimism.io',
      base: 'https://mainnet.base.org',
      polygon: 'https://polygon-rpc.com',
      zksync: 'https://mainnet.era.zksync.io',
      scroll: 'https://rpc.scroll.io'
    };
  }

  /**
   * Get gas prices from multiple sources with aggregation
   */
  async getGasPrices(network = 'mainnet') {
    // Check cache first
    const cacheKey = `gas-${network}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.data;
    }

    if (network === 'mainnet') {
      // Fetch from multiple sources and aggregate
      const promises = [];
      const sources = [];

      if (this.apiKeys.etherscan) {
        promises.push(this.sources.etherscan());
        sources.push('etherscan');
      }
      
      if (this.apiKeys.blocknative) {
        promises.push(this.sources.blockNative());
        sources.push('blocknative');
      }
      
      // Always try these free APIs
      promises.push(this.sources.gasNow());
      sources.push('gasnow');

      try {
        // Also try ETH Gas Station (has free tier)
        promises.push(this.sources.ethGasStation());
        sources.push('ethgasstation');
      } catch (e) {
        // Ignore if not configured
      }

      const results = await Promise.allSettled(promises);
      const validResults = results
        .filter(r => r.status === 'fulfilled' && r.value)
        .map(r => r.value);

      if (validResults.length === 0) {
        // Fallback to RPC-based estimation
        const rpcResult = await this.estimateFromRPC(network);
        this.cache.set(cacheKey, { data: rpcResult, timestamp: Date.now() });
        return rpcResult;
      }

      // Aggregate results (weighted average)
      const aggregated = this.aggregateResults(validResults, sources.filter((_, i) => results[i].status === 'fulfilled'));
      this.cache.set(cacheKey, { data: aggregated, timestamp: Date.now() });
      return aggregated;
    } else {
      // For L2s, use RPC-based estimation
      const result = await this.estimateFromRPC(network);
      this.cache.set(cacheKey, { data: result, timestamp: Date.now() });
      return result;
    }
  }

  /**
   * Aggregate multiple gas price sources
   */
  aggregateResults(results, sources) {
    const weights = {
      etherscan: 1.0,
      blocknative: 1.2,  // BlockNative tends to be more accurate
      ethgasstation: 0.9,
      gasnow: 1.0
    };

    let totalWeight = 0;
    const weighted = { rapid: 0, fast: 0, standard: 0, slow: 0, baseFee: 0, priorityFee: 0 };

    results.forEach((result, index) => {
      const source = sources[index];
      const weight = weights[source] || 1.0;
      totalWeight += weight;

      weighted.rapid += (result.rapid || result.fast) * weight;
      weighted.fast += result.fast * weight;
      weighted.standard += result.standard * weight;
      weighted.slow += result.slow * weight;
      
      if (result.baseFee) {
        weighted.baseFee += result.baseFee * weight;
      }
      if (result.priorityFee) {
        weighted.priorityFee += result.priorityFee * weight;
      }
    });

    return {
      rapid: Math.round(weighted.rapid / totalWeight * 10) / 10,
      fast: Math.round(weighted.fast / totalWeight * 10) / 10,
      standard: Math.round(weighted.standard / totalWeight * 10) / 10,
      slow: Math.round(weighted.slow / totalWeight * 10) / 10,
      baseFee: weighted.baseFee ? Math.round(weighted.baseFee / totalWeight * 10) / 10 : null,
      priorityFee: weighted.priorityFee ? Math.round(weighted.priorityFee / totalWeight * 10) / 10 : null,
      sources: sources,
      timestamp: Date.now()
    };
  }

  /**
   * Fetch from ETH Gas Station
   */
  async fetchFromEthGasStation() {
    try {
      const response = await axios.get('https://ethgasstation.info/api/ethgasAPI.json', {
        timeout: 5000
      });
      
      const data = response.data;
      
      return {
        rapid: data.fastest / 10,  // They return in deca-gwei
        fast: data.fast / 10,
        standard: data.average / 10,
        slow: data.safeLow / 10,
        source: 'ethgasstation'
      };
    } catch (error) {
      throw new Error(`ETH Gas Station: ${error.message}`);
    }
  }

  /**
   * Fetch from Etherscan
   */
  async fetchFromEtherscan() {
    if (!this.apiKeys.etherscan) {
      throw new Error('Etherscan API key not configured');
    }

    try {
      const response = await axios.get(
        `https://api.etherscan.io/api?module=gastracker&action=gasoracle&apikey=${this.apiKeys.etherscan}`,
        { timeout: 5000 }
      );

      const data = response.data.result;
      
      return {
        rapid: parseFloat(data.FastGasPrice),
        fast: parseFloat(data.ProposeGasPrice),
        standard: parseFloat(data.ProposeGasPrice),
        slow: parseFloat(data.SafeGasPrice),
        baseFee: parseFloat(data.suggestBaseFee),
        source: 'etherscan'
      };
    } catch (error) {
      throw new Error(`Etherscan: ${error.message}`);
    }
  }

  /**
   * Fetch from BlockNative
   */
  async fetchFromBlockNative() {
    if (!this.apiKeys.blocknative) {
      throw new Error('BlockNative API key not configured');
    }

    try {
      const response = await axios.get(
        'https://api.blocknative.com/gasprices/blockprices',
        {
          headers: {
            'Authorization': this.apiKeys.blocknative
          },
          timeout: 5000
        }
      );

      const blockPrices = response.data.blockPrices[0];
      const prices = blockPrices.estimatedPrices;
      
      // Map confidence levels to speeds
      const rapid = prices.find(p => p.confidence === 99);
      const fast = prices.find(p => p.confidence === 95);
      const standard = prices.find(p => p.confidence === 80);
      const slow = prices.find(p => p.confidence === 50);

      return {
        rapid: rapid?.price || prices[0].price,
        fast: fast?.price || prices[1].price,
        standard: standard?.price || prices[2].price,
        slow: slow?.price || prices[3].price,
        baseFee: blockPrices.baseFeePerGas,
        priorityFee: rapid?.maxPriorityFeePerGas,
        source: 'blocknative'
      };
    } catch (error) {
      throw new Error(`BlockNative: ${error.message}`);
    }
  }

  /**
   * Fetch from GasNow (Ethereum Foundation)
   */
  async fetchFromGasNow() {
    try {
      const response = await axios.get('https://api.gasnow.org/v3/gas/price?um=1100', {
        timeout: 5000
      });

      const data = response.data.data;
      
      return {
        rapid: data.rapid / 1e9,
        fast: data.fast / 1e9,
        standard: data.standard / 1e9,
        slow: data.slow / 1e9,
        source: 'gasnow'
      };
    } catch (error) {
      // GasNow may not always be available
      throw new Error(`GasNow: ${error.message}`);
    }
  }

  /**
   * Estimate gas from RPC endpoint (works for any network)
   */
  async estimateFromRPC(network) {
    const rpcUrl = this.rpcEndpoints[network];
    
    if (!rpcUrl) {
      throw new Error(`Unknown network: ${network}`);
    }

    try {
      // Get latest block to read base fee
      const blockResponse = await axios.post(rpcUrl, {
        jsonrpc: '2.0',
        method: 'eth_getBlockByNumber',
        params: ['latest', false],
        id: 1
      }, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 10000
      });

      const block = blockResponse.data.result;
      const baseFee = parseInt(block.baseFeePerGas, 16) / 1e9;

      // For EIP-1559 chains, calculate priority fees
      // These are reasonable defaults based on typical network conditions
      const priorityFeeMultipliers = {
        rapid: 3.0,
        fast: 2.0,
        standard: 1.5,
        slow: 1.0
      };

      // Adjust based on network congestion
      const congestionMultiplier = baseFee > 30 ? 1.5 : baseFee > 15 ? 1.2 : 1.0;

      const result = {
        rapid: Math.round((baseFee + 3 * congestionMultiplier) * 10) / 10,
        fast: Math.round((baseFee + 2 * congestionMultiplier) * 10) / 10,
        standard: Math.round((baseFee + 1.5 * congestionMultiplier) * 10) / 10,
        slow: Math.round((baseFee + 1 * congestionMultiplier) * 10) / 10,
        baseFee: Math.round(baseFee * 10) / 10,
        priorityFee: Math.round(1.5 * congestionMultiplier * 10) / 10,
        sources: ['rpc'],
        timestamp: Date.now()
      };

      // For L2s, adjust the gas prices (they're typically much lower)
      if (network !== 'mainnet') {
        const l2Adjustments = {
          arbitrum: 0.1,
          optimism: 0.01,
          base: 0.01,
          polygon: 0.001,
          zksync: 0.05,
          scroll: 0.05
        };

        const multiplier = l2Adjustments[network] || 1;
        result.rapid = Math.max(0.01, Math.round(result.rapid * multiplier * 1000) / 1000);
        result.fast = Math.max(0.01, Math.round(result.fast * multiplier * 1000) / 1000);
        result.standard = Math.max(0.01, Math.round(result.standard * multiplier * 1000) / 1000);
        result.slow = Math.max(0.01, Math.round(result.slow * multiplier * 1000) / 1000);
      }

      return result;
    } catch (error) {
      throw new Error(`RPC estimation failed: ${error.message}`);
    }
  }

  /**
   * Compare gas prices across multiple networks
   */
  async compareNetworks(networks) {
    const promises = networks.map(async network => {
      try {
        const gas = await this.getGasPrices(network);
        return {
          network,
          standard: gas.standard,
          fast: gas.fast,
          slow: gas.slow,
          baseFee: gas.baseFee
        };
      } catch (error) {
        return {
          network,
          error: error.message
        };
      }
    });

    return Promise.all(promises);
  }

  /**
   * Get gas price history
   */
  async getGasHistory(network = 'mainnet', hours = 24) {
    // For real implementation, this would query a database or external API
    // Here we'll use Etherscan's gas tracker history if available
    
    if (!this.apiKeys.etherscan) {
      // Return simulated data based on current price
      const current = await this.getGasPrices(network);
      return this.generateSimulatedHistory(current.standard, hours);
    }

    try {
      // Etherscan doesn't have a history endpoint, so we'll simulate
      // In production, you'd use a service like CryptoCompare or your own DB
      const current = await this.getGasPrices(network);
      return this.generateSimulatedHistory(current.standard, hours);
    } catch (error) {
      throw new Error(`Failed to get history: ${error.message}`);
    }
  }

  /**
   * Generate simulated history (for demo purposes)
   */
  generateSimulatedHistory(currentGas, hours) {
    const history = [];
    const now = Date.now();
    const hourMs = 60 * 60 * 1000;
    
    for (let i = hours; i >= 0; i--) {
      const time = new Date(now - i * hourMs);
      const variance = (Math.random() - 0.5) * currentGas * 0.3;
      const avg = Math.max(1, currentGas + variance);
      
      history.push({
        time: time.toLocaleString(),
        timestamp: time.getTime(),
        low: Math.round(avg * 0.7 * 10) / 10,
        avg: Math.round(avg * 10) / 10,
        high: Math.round(avg * 1.4 * 10) / 10
      });
    }
    
    return history;
  }

  /**
   * Get current ETH price
   */
  async getEthPrice() {
    const cacheKey = 'eth-price';
    const cached = this.cache.get(cacheKey);
    
    if (cached && Date.now() - cached.timestamp < 60000) {
      return cached.data;
    }

    try {
      const response = await axios.get(
        'https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd',
        { timeout: 5000 }
      );
      
      const price = response.data.ethereum.usd;
      this.cache.set(cacheKey, { data: price, timestamp: Date.now() });
      return price;
    } catch (error) {
      // Fallback to rough estimate
      return 2000;
    }
  }

  /**
   * Get best time suggestion based on historical patterns
   */
  getBestTimeSuggestion() {
    const hour = new Date().getUTCHours();
    
    // Gas tends to be lower during off-peak hours (UTC)
    // Based on typical Ethereum network patterns
    if (hour >= 0 && hour < 6) {
      return 'Now is typically a good time! (UTC 0:00-6:00)';
    } else if (hour >= 6 && hour < 12) {
      return 'Consider waiting for UTC 0:00-6:00 for lower gas';
    } else if (hour >= 12 && hour < 18) {
      return 'Gas is typically elevated. Wait for UTC 0:00-6:00 if possible';
    } else {
      return 'Evening UTC can be busy. Early morning (UTC 0:00-6:00) is often best';
    }
  }
}
