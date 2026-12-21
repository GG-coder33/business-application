import { X } from 'lucide-react';
import type { SystemCapabilities } from '../types.ts';

interface SetupGuideModalProps {
  open: boolean;
  capabilities: SystemCapabilities;
  onClose: () => void;
}

export function SetupGuideModal({ open, capabilities, onClose }: SetupGuideModalProps) {
  if (!open) return null;

  const llmStatus = capabilities.llmConfigured
    ? `Подключено${capabilities.llmModel ? ` (${capabilities.llmModel})` : ''}`
    : 'Локальные эвристики (ИИ опционально)';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-guide-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 shadow-lg">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="setup-guide-title" className="font-display text-lg font-bold text-slate-900">
              Подключение Telegram и источников поиска
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Что уже работает сейчас и что нужно от вас для полной автоматизации
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="h-8 w-8 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="font-medium text-slate-800">
              Поиск по OpenStreetMap (Nominatim + Overpass)
            </span>
            <span className="text-emerald-700 font-medium">Работает без ключей</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="font-medium text-slate-800">
              Поиск по Telegram (Lyzem) и вебу (DuckDuckGo)
            </span>
            <span className="text-emerald-700 font-medium">Работает без ключей</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="font-medium text-slate-800">Аудит сайта, дизайна и офферы</span>
            <span
              className={
                capabilities.llmConfigured ? 'text-emerald-700 font-medium' : 'text-slate-600'
              }
            >
              {llmStatus}
            </span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <span className="font-medium text-slate-800">Отправка ссылок в ваш Telegram</span>
            <span
              className={
                capabilities.telegramBotConfigured ? 'text-emerald-700 font-medium' : 'text-slate-500'
              }
            >
              {capabilities.telegramBotConfigured ? 'Бот настроен' : 'Не настроен (опционально)'}
            </span>
          </div>
        </div>

        <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
          <div>
            <p className="font-semibold text-slate-900 mb-1">
              1. Чтобы приложение само присылало вам ссылки в Telegram:
            </p>
            <ol className="list-decimal list-inside space-y-1 text-slate-600">
              <li>Создайте бота у <span className="font-mono text-slate-800">@BotFather</span> и получите токен.</li>
              <li>Узнайте свой <span className="font-mono text-slate-800">Chat ID</span> (например, через <span className="font-mono text-slate-800">@userinfobot</span>) и напишите боту <span className="font-mono text-slate-800">/start</span>.</li>
              <li>Добавьте в <span className="font-mono text-slate-800">.env</span> (или переменные окружения хостинга) <span className="font-mono text-slate-800">TELEGRAM_BOT_TOKEN</span> и <span className="font-mono text-slate-800">TELEGRAM_CHAT_ID</span> и перезапустите сервер.</li>
            </ol>
          </div>

          <div>
            <p className="font-semibold text-slate-900 mb-1">
              2. Поиск и аудит уже работают без API-ключей:
            </p>
            <p className="text-slate-600">
              Карта, геокодинг и поиск компаний используют открытые данные{' '}
              <span className="font-mono text-slate-800">OpenStreetMap</span> (Nominatim и Overpass API),
              а поиск по публичным Telegram-каналам и страницам в вебе — каталог{' '}
              <span className="font-mono text-slate-800">Lyzem</span> и{' '}
              <span className="font-mono text-slate-800">DuckDuckGo</span>. Аудит сайта, дизайна и
              текст оффера формируются локальными эвристиками прямо на сервере.
            </p>
          </div>

          <div>
            <p className="font-semibold text-slate-900 mb-1">
              3. Опционально — подключить ИИ-аудит (OpenAI-совместимый API):
            </p>
            <p className="text-slate-600">
              Добавьте в <span className="font-mono text-slate-800">.env</span> переменные{' '}
              <span className="font-mono text-slate-800">OPENAI_API_KEY</span>,{' '}
              <span className="font-mono text-slate-800">OPENAI_BASE_URL</span> (если провайдер
              отличается от OpenAI) и <span className="font-mono text-slate-800">OPENAI_MODEL</span>.
              Без них приложение продолжает работать на локальных эвристиках.
            </p>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
          >
            Понятно
          </button>
        </div>
      </div>
    </div>
  );
}
