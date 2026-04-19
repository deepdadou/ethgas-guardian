import axios from 'axios';
import { GasGuardian } from './gas-guardian.js';
import { ConfigManager } from './config.js';

export class AlertManager {
  constructor(config, guardian) {
    this.config = config || new ConfigManager();
    this.guardian = guardian || new GasGuardian(this.config);
    this.activeAlerts = new Map();
    this.alertHistory = [];
  }

  /**
   * Create a new alert
   */
  createAlert(options) {
    const alertId = `alert-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    const alert = {
      id: alertId,
      threshold: options.threshold || this.config.get('alertThreshold'),
      network: options.network || 'mainnet',
      type: options.type || 'below', // 'below' or 'above'
      duration: options.duration || this.config.get('alertDuration'),
      webhook: options.webhook || this.config.get('webhookUrl'),
      createdAt: Date.now(),
      triggered: false,
      triggeredAt: null,
      status: 'active'
    };

    this.activeAlerts.set(alertId, alert);
    return alertId;
  }

  /**
   * Start monitoring an alert
   */
  async startMonitoring(alertId) {
    const alert = this.activeAlerts.get(alertId);
    if (!alert) {
      throw new Error('Alert not found');
    }

    const startTime = Date.now();
    const endTime = startTime + (alert.duration * 60 * 1000);

    const checkAndNotify = async () => {
      if (Date.now() > endTime) {
        alert.status = 'expired';
        this.alertHistory.push({
          ...alert,
          expiredAt: Date.now()
        });
        this.activeAlerts.delete(alertId);
        return;
      }

      try {
        const gasData = await this.guardian.getGasPrices(alert.network);
        const currentGas = gasData.standard;

        const shouldTrigger = alert.type === 'below' 
          ? currentGas <= alert.threshold 
          : currentGas >= alert.threshold;

        if (shouldTrigger && !alert.triggered) {
          alert.triggered = true;
          alert.triggeredAt = Date.now();
          alert.triggeredPrice = currentGas;
          alert.status = 'triggered';

          // Send notification
          await this.sendNotification(alert, gasData);

          // Move to history and remove from active
          this.alertHistory.push(alert);
          this.activeAlerts.delete(alertId);
        }
      } catch (error) {
        console.error(`Alert check failed: ${error.message}`);
      }
    };

    // Check every 15 seconds
    const monitorInterval = setInterval(async () => {
      await checkAndNotify();
      
      // Clean up if alert is no longer active
      if (!this.activeAlerts.has(alertId)) {
        clearInterval(monitorInterval);
      }
    }, 15000);

    return {
      alertId,
      checkInterval: monitorInterval
    };
  }

  /**
   * Send notification via webhook
   */
  async sendWebhook(webhookUrl, data) {
    try {
      const payload = {
        text: `🚨 Gas Alert Triggered!`,
        gasPrice: data.current,
        threshold: data.threshold,
        timestamp: new Date().toISOString(),
        details: data.gasData
      };

      await axios.post(webhookUrl, payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 10000
      });

      return true;
    } catch (error) {
      throw new Error(`Webhook failed: ${error.message}`);
    }
  }

  /**
   * Send notification (supports multiple channels)
   */
  async sendNotification(alert, gasData) {
    const message = this.formatAlertMessage(alert, gasData);

    // Send webhook if configured
    if (alert.webhook) {
      await this.sendWebhook(alert.webhook, {
        threshold: alert.threshold,
        current: gasData.standard,
        gasData,
        alert
      });
    }

    // Log locally
    console.log(message);

    return message;
  }

  /**
   * Format alert message
   */
  formatAlertMessage(alert, gasData) {
    const icon = alert.triggered ? '🔔' : '⏰';
    const condition = alert.type === 'below' ? 'below' : 'above';
    
    return `${icon} Gas Alert: ${gasData.standard} gwei is ${condition} threshold of ${alert.threshold} gwei

Network: ${alert.network}
Slow: ${gasData.slow} gwei
Standard: ${gasData.standard} gwei  
Fast: ${gasData.fast} gwei
Rapid: ${gasData.rapid} gwei

Time: ${new Date().toLocaleString()}`;
  }

  /**
   * Get all active alerts
   */
  getActiveAlerts() {
    return Array.from(this.activeAlerts.values());
  }

  /**
   * Get alert history
   */
  getHistory(limit = 50) {
    return this.alertHistory.slice(-limit);
  }

  /**
   * Cancel an alert
   */
  cancelAlert(alertId) {
    const alert = this.activeAlerts.get(alertId);
    if (alert) {
      alert.status = 'cancelled';
      alert.cancelledAt = Date.now();
      this.alertHistory.push(alert);
      this.activeAlerts.delete(alertId);
      return true;
    }
    return false;
  }

  /**
   * Get alert by ID
   */
  getAlert(alertId) {
    return this.activeAlerts.get(alertId) || 
           this.alertHistory.find(a => a.id === alertId);
  }

  /**
   * Clear all alerts
   */
  clearAll() {
    this.activeAlerts.forEach((alert, id) => {
      alert.status = 'cleared';
      alert.clearedAt = Date.now();
      this.alertHistory.push(alert);
    });
    this.activeAlerts.clear();
    return true;
  }

  /**
   * Calculate savings estimate
   */
  calculateSavings(waitThreshold, currentGas, gasUnits = 21000) {
    if (currentGas <= waitThreshold) {
      return {
        wait: false,
        message: 'Current gas is already at or below threshold',
        currentCost: (currentGas * gasUnits) / 1e9
      };
    }

    const currentCost = (currentGas * gasUnits) / 1e9;
    const potentialCost = (waitThreshold * gasUnits) / 1e9;
    const savings = currentCost - potentialCost;
    const percentage = ((savings / currentCost) * 100).toFixed(1);

    return {
      wait: true,
      currentCost,
      potentialCost,
      savings,
      percentage,
      message: `Waiting could save ${savings.toFixed(6)} ETH (${percentage}%)`
    };
  }
}
