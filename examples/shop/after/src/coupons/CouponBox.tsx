export function CouponBox({ cart, onApplied }: Props) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const submit = async () => {
    if (!code) return;
    const result = await api.applyCoupon(code);
    if (result.error) { setError(result.error); return; }
    onApplied(result.cart);
  };
  return (
    <form>
      <Input name="code" value={code} onChange={e => setCode(e.target.value)} />
      {error && <ErrorText>{error}</ErrorText>}
      <Button disabled={!code} onClick={submit}>Apply coupon</Button>
    </form>
  );
}
