export type AiAction =
  | { type: 'set_budget'; categoryId: string; name?: string; amount: number; label: string } // name: category created by a prior action
  | { type: 'add_category'; name: string; icon: string; typeScope: 'expense' | 'income' | 'both'; label: string }
  | { type: 'set_cutoff'; day: number; label: string }
  | { type: 'set_diet'; protocol: string; eatStart: string; label: string }
  | { type: 'log_fast'; start: string; end: string; targetHours: number; label: string };
export type Notif = { id: string; title: string; body: string; url: string; read: boolean; createdAt: string };
export type Fast = { id: string; start: string; end: string; targetHours: string };

const API_BASE_URL = '/api'

class ApiClient {
  private token: string | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.token = localStorage.getItem('token');
    }
  }

  private async request(endpoint: string, options: RequestInit = {}) {
    const url = `${API_BASE_URL}${endpoint}`;
    const config: RequestInit = {
      headers: {
        'Content-Type': 'application/json',
        ...(this.token && { Authorization: `Bearer ${this.token}` }),
      },
      ...options,
    };

    let response: Response;
    try {
      response = await fetch(url, config);
    } catch {
      throw new Error('Tidak ada koneksi internet. Coba lagi saat online.');
    }
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Network error' }));
      throw new Error(error.message || 'Request failed');
    }

    return response.json();
  }

  // Auth
  async login(email: string, password: string) {
    const result = await this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    
    this.token = result.access_token;
    if (typeof window !== 'undefined') {
      localStorage.setItem('token', this.token!);
    }
    
    return result;
  }

  async register(email: string, password: string, name?: string) {
    const result = await this.request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
    
    this.token = result.access_token;
    if (typeof window !== 'undefined') {
      localStorage.setItem('token', this.token!);
    }
    
    return result;
  }

  async changePassword(currentPassword: string, newPassword: string) {
    return this.request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  async deleteAccount() {
    return this.request('/auth/delete-account', {
      method: 'DELETE',
    });
  }

  logout() {
    this.token = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('token');
    }
  }

  // Categories
  async getCategories() {
    return this.request('/categories');
  }

  async createCategory(data: { name: string; icon?: string; typeScope?: 'expense'|'income'|'both' }) {
    return this.request('/categories', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateCategory(id: string, data: { name?: string; icon?: string; typeScope?: 'expense'|'income'|'both' }) {
    return this.request(`/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteCategory(id: string) {
    return this.request(`/categories/${id}`, {
      method: 'DELETE',
    });
  }

  // Transactions
  async getTransactions(limit = 500) {
    return this.request(`/transactions?limit=${limit}`);
  }

  async createTransaction(data: {
    amount: number;
    type: 'expense' | 'income';
    note?: string;
    categoryId: string;
    date?: string;
    details?: { name: string; qty: number; price: number }[];
  }) {
    return this.request('/transactions', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateTransaction(id: string, data: {
    amount?: number;
    type?: 'expense' | 'income';
    note?: string;
    categoryId?: string;
    date?: string;
  }) {
    return this.request(`/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteTransaction(id: string) {
    return this.request(`/transactions/${id}`, {
      method: 'DELETE',
    });
  }

  // AI
  async parseAi(data: { text?: string; image?: string; mimeType?: string }): Promise<{
    intent?: 'transaksi' | 'pertanyaan' | 'perintah';
    items: {
      amount: number; type: 'expense' | 'income'; categoryId: string;
      title: string; description: string; date: string;
      details: { name: string; qty: number; price: number; discount?: number }[];
      suggestedCategory?: { name: string; icon: string };
    }[];
  }> {
    return this.request('/ai/parse', { method: 'POST', body: JSON.stringify(data) });
  }

  async insightAi(summary: object): Promise<{ summary: string; tips: string[] }> {
    return this.request('/ai/insight', { method: 'POST', body: JSON.stringify(summary) });
  }

  async foodAi(data: { lat: number; lng: number; slot: 'siang' | 'sore'; budget: number | null; recent: string[]; exclude: string[]; pool?: unknown[]; mode?: 'buka' | 'akhir' | null }): Promise<{
    places: {
      name: string; kind: string; menu: string; price: number | null; // price = AI estimate
      distance: string; openNow: boolean | null; reason: string; mapsUrl: string;
    }[];
    pool?: unknown[]; // fresh OpenStreetMap list to cache client-side
  }> {
    return this.request('/ai/food', { method: 'POST', body: JSON.stringify(data) });
  }

  async vocabAi(data: { avoid: string[] }): Promise<{
    word: string; partOfSpeech: string; phonetic: string; meaningId: string; meaningEn: string;
    examples: { en: string; id: string }[]; tip: string;
  }> {
    return this.request('/ai/vocab', { method: 'POST', body: JSON.stringify(data) });
  }

  // User Settings
  async getUserSettings() {
    return this.request('/user-settings');
  }

  // Ask about your own data / give a command ("berapa pengeluaran hari ini?", "atur anggaran makanan 1 juta")
  async askAi(text: string, tz: string): Promise<{ answer: string; actions: AiAction[] }> {
    return this.request('/ai/ask', { method: 'POST', body: JSON.stringify({ text, tz }) });
  }

  // In-app notification inbox
  async getNotifs(): Promise<{ items: Notif[]; unread: number }> {
    return this.request('/notifs');
  }

  async markNotifsRead(data: { all: true } | { ids: string[] }) {
    return this.request('/notifs', { method: 'PATCH', body: JSON.stringify(data) });
  }

  // Push notifications (this device)
  async subscribePush(subscription: PushSubscriptionJSON, tz: string) {
    return this.request('/push', { method: 'POST', body: JSON.stringify({ subscription, tz }) });
  }

  async unsubscribePush(endpoint: string) {
    return this.request('/push', { method: 'DELETE', body: JSON.stringify({ endpoint }) });
  }

  // Intermittent fasting
  async getFasts(): Promise<Fast[]> {
    return this.request('/fasts');
  }

  async startFast(data: { targetHours: number; start?: string; end?: string }): Promise<Fast> {
    return this.request('/fasts', { method: 'POST', body: JSON.stringify(data) });
  }

  async updateFast(id: string, data: { start?: string; end?: string }): Promise<Fast> {
    return this.request(`/fasts/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
  }

  async updateUserSettings(data: { monthlyCutoffDay?: number; fastProtocol?: string; fastEatStart?: string; fastAck?: boolean }) {
    return this.request('/user-settings', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  // Budgets
  async getBudgets() {
    return this.request('/budgets');
  }

  async createBudget(data: { amount: number; categoryId: string; period: string }) {
    return this.request('/budgets', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateBudget(id: string, data: { amount: number }) {
    return this.request(`/budgets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteBudget(id: string) {
    return this.request(`/budgets/${id}`, {
      method: 'DELETE',
    });
  }
}

export const apiClient = new ApiClient();