test('cancel', async () => {
  await expect(cancelOrder('1', other)).rejects.toThrow('Not your order');
  await expect(cancelOrder('2', owner)).rejects.toThrow('Too late');
});
