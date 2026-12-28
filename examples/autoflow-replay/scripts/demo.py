def run(game, *, rounds=1):
    for _ in range(rounds):
        game.click("confirm", random_offset=0, random_interval=(0.2, 0.2))
    return rounds
