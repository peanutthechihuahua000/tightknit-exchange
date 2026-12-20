// Card payments via Stripe Connect. The browser never sees card numbers
// or secret keys: it asks the Supabase Edge Function "stripe-payments"
// for a Stripe-hosted page (payout setup or checkout) and goes there.
import { supabase } from './supabaseClient.js';

async function callStripe(action, extra = {}){
  const { data, error } = await supabase.functions.invoke('stripe-payments', {
    body: { action, ...extra }
  });
  if(error){
    let msg = 'Payments are not switched on yet.';
    try{
      const body = await error.context?.json();
      if(body?.error) msg = body.error;
    }catch(_){}
    throw new Error(msg);
  }
  if(!data?.url) throw new Error(data?.error || 'Payments are not switched on yet.');
  window.location.href = data.url;
}

// Seller/provider/driver/employee: one-time Stripe payout setup.
export function startPayoutSetup(){
  return callStripe('onboard');
}

// Buyer/client/employer: pay for a deal by card (fee added on top,
// receiver gets the full agreed amount).
export function startCardPayment(dealId){
  return callStripe('checkout', { deal_id: dealId });
}
