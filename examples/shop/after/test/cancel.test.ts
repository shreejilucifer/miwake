test('cancel', async () => {
  await expect(cancelOrder('1', other)).rejects.toThrow('Not your order');
});
