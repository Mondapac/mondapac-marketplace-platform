@echo off
rem The pilot on this computer with a stand-in for Stripe: checkout, card, bank check, declined card, refund and
rem payout account can be walked without any network to Stripe and without a key. It is NOT Stripe: no card is
rem charged, no money moves, and it proves nothing about Stripe itself. It deletes nothing.
rem Guide: scripts\stripe-test\PAY-TEST.md. Start without it again: scripts\pilot-local.bat.
setlocal
echo Card payments will go to a STAND-IN on this computer, not to Stripe.
echo Orders you pay here stay in the pilot data of this computer, like orders of any other test.
echo.
set "STRIPE_STAND_IN=1"
call "%~dp0pilot-local.bat" start
endlocal
