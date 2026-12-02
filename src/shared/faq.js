/**
 * FAQ — hook partagé pour le Dashboard pilote
 * Gère l'état d'ouverture/fermeture d'une section FAQ et expose le titre traduit.
 *
 * Usage :
 *   const { faqOpen, toggleFaq, faqTitle } = useFAQ()
 *   <section v-if="faqOpen" ...>
 */
import { ref } from 'vue'
import { t } from '../i18n'

export function useFAQ() {
  const faqOpen = ref(false)

  function toggleFaq() {
    faqOpen.value = !faqOpen.value
  }

  const faqTitle = t('pilot.dashboard.faq')

  return {
    faqOpen,
    toggleFaq,
    faqTitle,
  }
}
