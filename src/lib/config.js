import fs from 'fs';
import path from 'path';
import os from 'os';

export class ConfigManager {
  constructor() {
    this.configDir = path.join(os.homedir(), '.ethgas-guardian');
    this.configFile = path.join(this.configDir, 'config.json');
    this.ensureConfigDir();
    this.config = this.loadConfig();
  }

  ensureConfigDir() {
    if (!fs.existsSync(this.configDir)) {
      fs.mkdirSync(this.configDir, { recursive: true });
    }
  }

  loadConfig() {
    if (fs.existsSync(this.configFile)) {
      try {
        const content = fs.readFileSync(this.configFile, 'utf-8');
        return JSON.parse(content);
      } catch (error) {
        return this.getDefaultConfig();
      }
    }
    return this.getDefaultConfig();
  }

  getDefaultConfig() {
    return {
      // API Keys (can also be set via environment variables)
      etherscanApiKey: null,
      blocknativeApiKey: null,
      
      // Default settings
      defaultNetwork: 'mainnet',
      refreshInterval: 30,
      
      // Alert settings
      alertThreshold: 20,
      alertDuration: 60,
      
      // Display settings
      showUsdEstimates: true,
      defaultGasUnits: 21000,
      
      // History settings
      historyRetention: 168, // hours
      
      // Notifications
      webhookUrl: null,
      
      // Advanced
      cacheTimeout: 10000,
      requestTimeout: 5000
    };
  }

  get(key) {
    return this.config[key];
  }

  set(key, value) {
    this.config[key] = value;
    this.save();
  }

  getAll() {
    return { ...this.config };
  }

  save() {
    fs.writeFileSync(
      this.configFile,
      JSON.stringify(this.config, null, 2),
      'utf-8'
    );
  }

  reset() {
    this.config = this.getDefaultConfig();
    this.save();
  }

  validate() {
    const errors = [];
    
    if (this.config.refreshInterval < 5) {
      errors.push('refreshInterval must be at least 5 seconds');
    }
    
    if (this.config.alertThreshold < 0) {
      errors.push('alertThreshold must be positive');
    }
    
    return errors;
  }

  /**
   * Import config from a file
   */
  importFromFile(filePath) {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const imported = JSON.parse(content);
      this.config = { ...this.getDefaultConfig(), ...imported };
      this.save();
      return true;
    } catch (error) {
      throw new Error(`Failed to import config: ${error.message}`);
    }
  }

  /**
   * Export config to a file
   */
  exportToFile(filePath) {
    try {
      fs.writeFileSync(
        filePath,
        JSON.stringify(this.config, null, 2),
        'utf-8'
      );
      return true;
    } catch (error) {
      throw new Error(`Failed to export config: ${error.message}`);
    }
  }
}
