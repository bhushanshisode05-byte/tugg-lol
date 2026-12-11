// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state=vi.hoisted(()=>({rows:[] as any[],recovery:[] as any[],expired:0,provider:vi.fn(),process:vi.fn(),updates:[] as any[],mode:"dodo",stored:{status:"paid"} as any}));
vi.mock("@/lib/server-utils.server",()=>({config:()=>({paymentProvider:state.mode,paymentsEnv:"sandbox"})}));
vi.mock("@/lib/payments/dodo.server",()=>({createDodoProvider:state.provider}));
vi.mock("@/lib/payments/fulfillment.server",()=>({processDodoEvent:state.process}));
vi.mock("@/integrations/supabase/client.server",()=>({supabaseAdmin:{
  rpc:async()=>({data:{rows:state.rows,expired:state.expired},error:null}),
  from:()=>{const q:any={select:()=>q,eq:()=>q,is:()=>q,not:()=>q,or:()=>q,order:()=>q,limit:()=>q,update:(v:any)=>{state.updates.push(v);return q;},insert:()=>q,single:async()=>({data:state.stored,error:null}),then:(r:any)=>r({error:null,data:state.recovery})};return q;},
}}));
import { reconcileDodo } from "@/lib/payments/dodo-reconcile.server";
beforeEach(()=>{state.rows=[];state.recovery=[];state.expired=0;state.mode="dodo";state.updates=[];state.stored={status:"paid"};state.provider.mockReset();state.process.mockReset();});
it("empty pending batch needs no credentials and performs zero provider calls",async()=>{
 expect(await reconcileDodo()).toEqual({checked:0,finalized:0,expired:0,errors:0});expect(state.provider).not.toHaveBeenCalled();
});
it("expired orders stop before provider setup",async()=>{state.expired=1;expect(await reconcileDodo()).toHaveProperty("expired",1);expect(state.provider).not.toHaveBeenCalled();});
it("PayGlocal selection leaves Dodo dormant",async()=>{state.mode="payglocal";expect(await reconcileDodo()).toHaveProperty("skipped");expect(state.provider).not.toHaveBeenCalled();});
const row={id:"12345678-1234-4234-8234-123456789abc",checkout_id:"cs",payment_id:null,reconcile_count:2};
it("recovers stored checkout through Dodo status then verified payment",async()=>{
 state.rows=[row];const payment={payment_id:"p",status:"succeeded",checkout_session_id:"cs",metadata:{tugg_order_id:row.id,tugg_environment:"sandbox"}};
 const provider={checkoutStatus:vi.fn(async()=>({payment_id:"p"})),payment:vi.fn(async()=>payment)};state.provider.mockReturnValue(provider);
 expect(await reconcileDodo()).toMatchObject({checked:1,finalized:1,errors:0});
 expect(provider.checkoutStatus).toHaveBeenCalledWith("cs");expect(provider.payment).toHaveBeenCalledWith("p");
 expect(state.process).toHaveBeenCalledWith({type:"payment.succeeded",data:{payment_id:"p"}},provider,payment);
 expect(state.updates).toContainEqual(expect.objectContaining({reconcile_count:3,reconcile_result:"paid"}));
});
it("pending status never applies a bundle",async()=>{state.rows=[row];state.provider.mockReturnValue({checkoutStatus:async()=>({payment_id:"p"}),payment:async()=>({status:"processing",checkout_session_id:"cs",metadata:{tugg_order_id:row.id,tugg_environment:"sandbox"}})});await reconcileDodo();expect(state.process).not.toHaveBeenCalled();});
it("cross-order status is refused before fulfillment",async()=>{state.rows=[{...row,payment_id:"stored"}];state.provider.mockReturnValue({checkoutStatus:async()=>({payment_id:"other"})});expect(await reconcileDodo()).toHaveProperty("errors",1);expect(state.process).not.toHaveBeenCalled();});
it("a paid matchup still waiting on moderation is retried and recorded as pending, not finalized",async()=>{
 state.rows=[{...row,payment_id:"p"}];state.stored={status:"paid",kind:"standard",review_allowed:null,refund_status:null};
 const payment={payment_id:"p",status:"succeeded",checkout_session_id:"cs",metadata:{tugg_order_id:row.id,tugg_environment:"sandbox"}};
 const provider={checkoutStatus:vi.fn(async()=>({payment_id:"p"})),payment:vi.fn(async()=>payment)};state.provider.mockReturnValue(provider);
 expect(await reconcileDodo()).toMatchObject({checked:1,finalized:0,errors:0});
 expect(state.process).toHaveBeenCalledWith({type:"payment.succeeded",data:{payment_id:"p"}},provider,payment);
 expect(state.updates).toContainEqual(expect.objectContaining({reconcile_result:"moderation_pending"}));
});

it("supplements the old RPC with an incomplete paid creation and retains the completion marker", async () => {
 state.recovery=[{...row,payment_id:"p"}]; state.stored={status:"paid",kind:"standard",review_allowed:true,refund_status:null,reconcile_result:"creation_complete"};
 const payment={payment_id:"p",status:"succeeded",checkout_session_id:"cs",metadata:{tugg_order_id:row.id,tugg_environment:"sandbox"}};
 state.provider.mockReturnValue({payment:vi.fn(async()=>payment)});
 expect(await reconcileDodo()).toMatchObject({checked:1,finalized:1,errors:0});
 expect(state.updates).toContainEqual(expect.objectContaining({reconcile_result:"creation_complete"}));
});
it("deduplicates RPC and recovery rows", async () => {
 state.rows=[row]; state.recovery=[row];
 const payment={payment_id:"p",status:"succeeded",checkout_session_id:"cs",metadata:{tugg_order_id:row.id,tugg_environment:"sandbox"}};
 state.provider.mockReturnValue({checkoutStatus:async()=>({payment_id:"p"}),payment:async()=>payment});
 expect(await reconcileDodo()).toHaveProperty("checked",1); expect(state.process).toHaveBeenCalledTimes(1);
});
