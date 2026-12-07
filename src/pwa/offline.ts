import {useOnline} from '@reactuses/core'

/**
 * The device has no network (`navigator.onLine`): every request to the
 * server fails now, with the usual «Не удалось связаться с сервером…».
 */
export const useOffline = () => useOnline() === false
